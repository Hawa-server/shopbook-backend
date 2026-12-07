// correction.create (BE10, Epic 3B): a RETURN (Part A) or an EXCHANGE (Part
// B) of items from one sale. A PERMANENT record with its own receipt number;
// the original sale is never changed. Everything in ONE transaction
// (runOperation's): the correction, its items, stock movements, the receipt
// registry, the customer's debt lots and cached balance.
//
// The rules (server plan "Returns and exchanges", Decision 3-10, ADR-21):
// - Each item coming back names its exact sale line, OR (owner's decision,
//   25 Nov 2026) the going-out item of an earlier exchange of the same sale
//   (the bag a customer got in exchange can be returned later, by the same
//   rules: capped by what went out, valued at the price it went out at, the
//   return period counted from the exchange). Its value is that line's
//   agreed price per unit, or LOWER with a note (never higher), and its line
//   value comes from the shared sale rule (halves up).
// - An EXCHANGE also has items going out: any product or size, priced like a
//   sale (the set price of the version the phone used, for the original
//   sale's retail/wholesale choice; a changed price needs a note; the server
//   sets the cost).
// - What comes back, net of what goes out, is settled:
//   · worth MORE back (every return; an exchange for cheaper goods): the
//     debt still owed on THAT sale first, then money back (up to what was
//     paid for that sale, less earlier refunds), then kept as credit, or no
//     refund (with a note). The phone records refund, credit and no refund;
//     the server works out the debt part as what's left.
//   · worth MORE going out (an exchange for dearer goods): the customer pays
//     the difference now (extraPaid, cash or MoMo) and/or on credit
//     (extraCredit: a new debt lot, `exchange_credit`).
//   The parts must add up exactly (also database CHECKs).
// - Never refused for what happened at the stall (money or goods have
//   already changed hands): money back beyond the rules → `refundCheck`;
//   more items back than were sold (two phones offline) → `overReturn`
//   (owner's decision, 19 Nov 2026); after the return period →
//   `afterReturnPeriod`; a payment method switched off → `methodDisabled`;
//   items going out: stock below zero → `belowZeroOnArrival`, below cost →
//   `belowCost` (owner only), an older price → `olderPrice`, a rounded half
//   yard → `roundedLine`. Only impossible requests are rejected.
// - Associates may correct only their OWN sales (Decision 3-4).
// - Lock order: the customer FIRST (the phone names it, so nothing is read
//   before it's locked: the BE9 lesson), then the sale, its lines, then the
//   products and sizes going out (sorted by ID).
// - No reversal of a correction (owner's decision, 19 Nov 2026).

const { z } = require('zod');
const { Op } = require('sequelize');
const locale = require('../../locale');
const rule = require('../../services/saleRule');
const stock = require('../../services/stock');
const debtLots = require('../../services/debtLots');
const { dateIn } = require('../../lib/time');
const { daysBetween } = require('../../services/reminderRule');
const { flagsFor } = require('../../services/saleView');
const { versionOf, pricesAt } = require('./sales');
const { insertNew, clockSkew, registerReceipt, markMoneyRecorded, updateDebts, lockCustomer, closedWhenArrived } = require('./common');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_QUANTITY = 100000; // in the product's own unit; ×2 in units for yards
const REASONS = ['wrong_size', 'wrong_item', 'faulty', 'changed_mind', 'seller_mistake', 'other'];

const id = () => z.string().trim().toLowerCase().regex(UUID, 'Must be an ID made with crypto.randomUUID().');
const tidy = (t) => t.normalize('NFC').trim().replace(/\s+/g, ' ');
const note = () => z.string().transform(tidy).pipe(z.string().min(1, 'Write a note.').max(200, 'Use at most 200 characters.'));
const amount = () => z.number().int('Use whole minor units.').min(0).max(1e15);
const quantity = () => z.number().int('Use whole units (half yards for yard products).').min(1, 'The quantity must be at least 1.').max(MAX_QUANTITY * 2);
const invalid = (ctx, fields) => ctx.reject('VALIDATION_FAILED', 'Check the highlighted fields.', fields);
const mismatch = (ctx, fields) => ctx.reject('CORRECTION_TOTALS_MISMATCH', "The correction's figures don't add up.", fields);

// An item coming back: its exact sale line, how many, the value per unit.
const inItemSchema = z.object({
  itemId: id(), // also the ID of its return_in / exchange_in stock movement
  saleItemId: id().optional(), // the sale line it comes from …
  exchangeItemId: id().optional(), // … or an earlier exchange's going-out item (exactly one of the two)
  quantityUnits: quantity(),
  priceMinor: amount(), // the value per unit given back (the line's agreed price, or lower with a note)
  priceNote: note().nullable().optional(),
  condition: z.enum(['restock', 'damaged'], { error: 'Choose back in stock or damaged.' }),
  removalId: id().nullable().optional(), // a damaged item's removal movement (required when damaged)
}).strict().refine((i) => (i.saleItemId === undefined) !== (i.exchangeItemId === undefined), { message: 'Give saleItemId or exchangeItemId (one of them).', path: ['saleItemId'] });

// An item going out in an exchange: priced exactly like a sale line.
const outItemSchema = z.object({
  itemId: id(), // also the ID of its exchange_out stock movement
  productId: id(),
  sizeId: id().nullable(),
  quantityUnits: quantity(),
  productVersion: z.number().int().min(1).optional(),
  productEditOpId: id().optional(),
  sizeVersion: z.number().int().min(1).optional(),
  sizeEditOpId: id().optional(),
  setPriceMinor: amount(),
  agreedPriceMinor: amount(),
  lineTotalMinor: amount(),
  priceNote: note().nullable().optional(),
}).strict()
  .refine((i) => (i.productVersion === undefined) !== (i.productEditOpId === undefined), { message: 'Give productVersion or productEditOpId (one of them).', path: ['productVersion'] })
  .refine((i) => (i.sizeId === null
    ? i.sizeVersion === undefined && i.sizeEditOpId === undefined
    : (i.sizeVersion === undefined) !== (i.sizeEditOpId === undefined)), { message: 'With a size, give sizeVersion or sizeEditOpId (one of them); without one, neither.', path: ['sizeVersion'] });

// What every correction has.
const common = {
  correctionId: id(),
  receiptNumber: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,4}-[0-9]{1,9}$/, 'A receipt number looks like K7M-0042.'),
  locationId: id(),
  saleId: id(),
  customerId: id().nullable(),
  reason: z.enum(REASONS, { error: 'Choose a reason.' }),
  note: note().nullable().optional(),
  items: z.array(inItemSchema).min(1, 'Choose at least one item coming back.').max(100),
  valueInMinor: amount(),
  debtReducedMinor: amount(),
  refundMinor: amount(),
  refundMethod: z.string().trim().min(1).max(30).nullable().optional(),
  keptAsCreditMinor: amount(),
  noRefundMinor: amount(),
  recordedAt: z.iso.datetime({ error: 'Give the time it was recorded (UTC ISO 8601).' }),
};

const correctionSchema = z.discriminatedUnion('type', [
  z.object({ ...common, type: z.literal('return') }).strict(),
  z.object({
    ...common,
    type: z.literal('exchange'),
    outItems: z.array(outItemSchema).min(1, 'Choose at least one item going out.').max(100),
    valueOutMinor: amount(),
    extraPaidMinor: amount(),
    extraPaidMethod: z.string().trim().min(1).max(30).nullable().optional(),
    extraCreditMinor: amount(),
  }).strict(),
]);

// A payment method code: unknown → rejected; switched off → saved, flagged.
function checkMethod(ctx, method, field, enabled, flags) {
  if (!Object.hasOwn(locale.PAYMENT_METHODS, method)) ctx.reject('PAYMENT_METHOD_UNKNOWN', 'Unknown payment method.', { [field]: 'Unknown payment method.' });
  if (!enabled.includes(method)) flags.methodDisabled = true;
}

// What was PAID for a sale so far (its payments, repayments allocated to
// its own debt lot by the lot rebuild as it stands now, and money paid in
// earlier exchanges of it), less the money already given back by earlier
// corrections of it (flagged ones included: the money left the drawer
// either way). Also its lot's outstanding debt.
async function moneyOfSale(ctx, sale, customerId, earlier) {
  const s = ctx.s;
  const t = { transaction: ctx.transaction };
  const payments = await s.SalePayment.findAll({ where: { saleId: sale.id }, attributes: ['amountMinor'], raw: true, ...t });
  // The sale's own debts for this customer: its credit part, and the credit
  // part of any exchange of it (BE10).
  const exchangeIds = earlier.filter((c) => Number(c.extraCreditMinor) > 0).map((c) => c.id);
  const lots = customerId ? await s.DebtLot.findAll({
    where: { customerId, [Op.or]: [{ sourceType: 'credit_sale', sourceId: sale.id }, ...(exchangeIds.length ? [{ sourceType: 'exchange_credit', sourceId: exchangeIds }] : [])] },
    raw: true, ...t,
  }) : [];
  const repaid = lots.length
    ? await s.DebtAllocation.findAll({ where: { debtLotId: lots.map((l) => l.id), sourceType: 'repayment' }, attributes: ['amountMinor'], raw: true, ...t })
    : [];
  const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key]), 0);
  return {
    refundableMinor: sum(payments, 'amountMinor') + sum(repaid, 'amountMinor') + sum(earlier, 'extraPaidMinor') - sum(earlier, 'refundMinor'),
    lotOutstandingMinor: sum(lots, 'outstandingMinor'),
    hasDebt: lots.length > 0,
  };
}

// The items coming back: each against its sale line (value, notes, and how
// much of the line came back before: more than sold → overReturn).
async function itemsComingBack(ctx, p, lines, exchangeLines, flags) {
  const seen = new Set();
  const items = [];
  for (const [index, item] of p.items.entries()) {
    // A sale line, or a going-out item of an earlier exchange of this sale.
    const fromExchange = item.exchangeItemId !== undefined;
    const field = fromExchange ? 'exchangeItemId' : 'saleItemId';
    const line = fromExchange ? exchangeLines.get(item.exchangeItemId) : lines.get(item.saleItemId);
    if (!line) ctx.reject('NOT_FOUND', fromExchange ? "This item didn't go out in an exchange of that sale." : "This item isn't a line of that sale.", { [`items.${index}.${field}`]: 'Not a line of this sale.' });
    if (seen.has(line.id)) invalid(ctx, { [`items.${index}.${field}`]: 'Each line once per correction.' });
    seen.add(line.id);
    if (item.quantityUnits > MAX_QUANTITY * line.unitScale) invalid(ctx, { [`items.${index}.quantityUnits`]: 'Use at most 100,000.' });
    const agreed = Number(fromExchange ? line.priceMinor : line.agreedPriceMinor); // the price it went out at
    if (item.priceMinor > agreed) invalid(ctx, { [`items.${index}.priceMinor`]: `Never more than the price it was sold at (${agreed}).` });
    if (item.priceMinor < agreed && !item.priceNote) invalid(ctx, { [`items.${index}.priceNote`]: 'Add a note for the lower value.' });
    if (item.condition === 'damaged' && !item.removalId) invalid(ctx, { [`items.${index}.removalId`]: 'A damaged item needs its removal ID.' });
    if (item.condition === 'restock' && item.removalId) invalid(ctx, { [`items.${index}.removalId`]: 'Only a damaged item has a removal.' });

    const before = await ctx.s.CorrectionItem.findAll({
      where: { [fromExchange ? 'originalCorrectionItemId' : 'originalSaleItemId']: line.id, direction: 'in' }, attributes: ['quantityUnits'], raw: true, transaction: ctx.transaction,
    });
    const returnedBefore = before.reduce((n, r) => n + r.quantityUnits, 0);
    if (returnedBefore + item.quantityUnits > line.quantityUnits) flags.overReturn = true; // saved, never refused (Decision 3-11)

    const { lineTotalMinor } = rule.lineTotal(item.quantityUnits, item.priceMinor, line.unitScale);
    items.push({ item, line, fromExchange, lineValueMinor: lineTotalMinor, since: fromExchange ? line.exchangedAt : null });
  }
  return items;
}

// The items going out (exchanges): priced like sale lines, from the version
// the phone used, for the original sale's retail/wholesale choice. Their
// products and sizes are locked (in ID order) after the sale's lines.
async function itemsGoingOut(ctx, p, sale, flags) {
  const productIds = [...new Set(p.outItems.map((i) => i.productId))].sort();
  const sizeIds = [...new Set(p.outItems.map((i) => i.sizeId).filter(Boolean))].sort();
  const products = new Map((await ctx.lock('products', 'Product', { id: productIds })).map((r) => [r.id, r]));
  const sizes = new Map((sizeIds.length ? await ctx.lock('products', 'ProductSize', { id: sizeIds }) : []).map((r) => [r.id, r]));
  const out = [];
  for (const [index, item] of p.outItems.entries()) {
    const at = (field) => `outItems.${index}.${field}`;
    const product = products.get(item.productId);
    if (!product) ctx.reject('NOT_FOUND', "This exchange names a product that doesn't exist.", { [at('productId')]: 'Unknown product.' });
    const size = item.sizeId ? sizes.get(item.sizeId) : null;
    if (item.sizeId && (!size || size.productId !== item.productId)) ctx.reject('NOT_FOUND', "This exchange names a size that doesn't exist for this product.", { [at('sizeId')]: 'Unknown size.' });
    if (item.quantityUnits > MAX_QUANTITY * product.unitScale) invalid(ctx, { [at('quantityUnits')]: 'Use at most 100,000.' });

    const productVersion = await versionOf(ctx, { kind: 'product', entityId: product.id, version: item.productVersion, editOpId: item.productEditOpId, index, list: 'outItems' });
    const sizeVersion = size ? await versionOf(ctx, { kind: 'size', entityId: size.id, version: item.sizeVersion, editOpId: item.sizeEditOpId, index, list: 'outItems' }) : null;
    const productPrices = await pricesAt(ctx, { productId: product.id, version: productVersion, index, kind: 'product', list: 'outItems' });
    const sizePrices = size ? await pricesAt(ctx, { productId: product.id, sizeId: size.id, version: sizeVersion, index, kind: 'size', list: 'outItems' }) : null;
    const setPriceMinor = rule.setPrice(sale.priceType, productPrices, sizePrices);
    if (item.setPriceMinor !== setPriceMinor) ctx.reject('PRICE_VERSION_MISMATCH', "This item's set price isn't the price of the version it names.", { [at('setPriceMinor')]: `The set price of that version is ${setPriceMinor}.` });
    if (item.agreedPriceMinor !== setPriceMinor && !item.priceNote) invalid(ctx, { [at('priceNote')]: 'Add a note for the changed price.' });
    const { lineTotalMinor, rounded } = rule.lineTotal(item.quantityUnits, item.agreedPriceMinor, product.unitScale);
    if (item.lineTotalMinor !== lineTotalMinor) mismatch(ctx, { [at('lineTotalMinor')]: `Expected ${lineTotalMinor}.` });
    if (rounded) flags.roundedLine = true;
    const unitCostMinor = rule.unitCost(productPrices, sizePrices);
    if (unitCostMinor !== null && item.agreedPriceMinor < unitCostMinor) flags.belowCost = true;
    if (productVersion < product.version || (size && sizeVersion < size.version)) {
      const currentProduct = await pricesAt(ctx, { productId: product.id, version: product.version, index, kind: 'product', list: 'outItems' });
      const currentSize = size ? await pricesAt(ctx, { productId: product.id, sizeId: size.id, version: size.version, index, kind: 'size', list: 'outItems' }) : null;
      if (rule.setPrice(sale.priceType, currentProduct, currentSize) !== setPriceMinor) flags.olderPrice = true;
    }
    out.push({ item, product, size, productVersion, sizeVersion, setPriceMinor, unitCostMinor, lineTotalMinor });
  }
  return out;
}

// correction.create: a return or an exchange.
async function correctionHandler(ctx, p) {
  const exchange = p.type === 'exchange';
  const flags = {
    overReturn: false, refundCheck: false, afterReturnPeriod: false, afterDayClose: false, methodDisabled: false, clockSkew: false,
    ...(exchange ? { belowZeroOnArrival: false, belowCost: false, olderPrice: false, roundedLine: false } : {}),
  };

  // 1. The customer FIRST (the phone names it), then the sale, then its lines.
  if (p.customerId) await lockCustomer(ctx, p.customerId);
  const [sale] = await ctx.lock('sale', 'Sale', { id: p.saleId });
  if (!sale) ctx.reject('NOT_FOUND', "This sale doesn't exist.", { saleId: 'Unknown sale.' });
  if (sale.customerId && sale.customerId !== p.customerId) invalid(ctx, { customerId: "Use the sale's own customer." });
  if (ctx.membership.role === 'associate' && sale.recordedBy !== ctx.user.id) {
    ctx.reject('FORBIDDEN', 'Sales associates can correct only their own sales. Ask the manager.');
  }
  const lines = new Map((await ctx.lock('saleLines', 'SaleItem', { saleId: sale.id })).map((l) => [l.id, l]));
  // Earlier corrections of this sale (read after the sale is locked, so every
  // one already saved is seen), and the items that went out in its exchanges.
  const earlier = await ctx.s.Correction.findAll({
    where: { originalSaleId: sale.id }, attributes: ['id', 'type', 'refundMinor', 'extraPaidMinor', 'extraCreditMinor', 'recordedAt'], raw: true, transaction: ctx.transaction,
  });
  const exchangedAt = new Map(earlier.filter((c) => c.type === 'exchange').map((c) => [c.id, c.recordedAt]));
  const exchangeLines = new Map(exchangedAt.size === 0 ? [] : (await ctx.s.CorrectionItem.findAll({
    where: { correctionId: [...exchangedAt.keys()], direction: 'out' }, raw: true, transaction: ctx.transaction,
  })).map((i) => [i.id, { ...i, exchangedAt: exchangedAt.get(i.correctionId) }]));
  const location = await ctx.s.Location.findOne({ where: { id: p.locationId }, transaction: ctx.transaction });
  if (!location) ctx.reject('NOT_FOUND', "This shop doesn't exist.", { locationId: 'Unknown shop.' });

  // 2. What comes back, and (exchanges) what goes out: products locked after the lines.
  const comingBack = await itemsComingBack(ctx, p, lines, exchangeLines, flags);
  const goingOut = exchange ? await itemsGoingOut(ctx, p, sale, flags) : [];

  // 3. The settlement: the parts add up exactly; the debt part is what's left.
  const valueInMinor = comingBack.reduce((n, i) => n + i.lineValueMinor, 0);
  const valueOutMinor = goingOut.reduce((n, i) => n + i.lineTotalMinor, 0);
  if (p.valueInMinor !== valueInMinor) mismatch(ctx, { valueInMinor: `Expected ${valueInMinor}.` });
  if (exchange && p.valueOutMinor !== valueOutMinor) mismatch(ctx, { valueOutMinor: `Expected ${valueOutMinor}.` });
  const backMinor = Math.max(valueInMinor - valueOutMinor, 0); // settled like a return
  const owedMinor = Math.max(valueOutMinor - valueInMinor, 0); // the customer pays it
  const debtReducedMinor = backMinor - p.refundMinor - p.keptAsCreditMinor - p.noRefundMinor;
  if (debtReducedMinor < 0) mismatch(ctx, { refundMinor: 'Money back, credit and no refund are more than the value coming back.' });
  if (p.debtReducedMinor !== debtReducedMinor) mismatch(ctx, { debtReducedMinor: `Expected ${debtReducedMinor}.` });
  const extraPaidMinor = exchange ? p.extraPaidMinor : 0;
  const extraCreditMinor = exchange ? p.extraCreditMinor : 0;
  if (extraPaidMinor + extraCreditMinor !== owedMinor) mismatch(ctx, { extraPaidMinor: `Paid now and on credit must add up to ${owedMinor}.` });

  const money = await moneyOfSale(ctx, sale, p.customerId, earlier);
  if (debtReducedMinor > 0 && !money.hasDebt) invalid(ctx, { debtReducedMinor: 'This sale had no debt: settle it with money back, credit or no refund.' });
  if (p.keptAsCreditMinor > 0 && !p.customerId) invalid(ctx, { customerId: 'Choose a customer to keep it as credit for.' });
  if (extraCreditMinor > 0 && !p.customerId) invalid(ctx, { customerId: 'Choose a customer for the part on credit.' });
  if (p.noRefundMinor > 0 && !p.note) invalid(ctx, { note: 'Write why there is no refund.' });
  if (p.reason === 'other' && !p.note) invalid(ctx, { note: 'Write what happened.' });

  const settings = await ctx.s.BusinessSettings.findOne({ where: {}, transaction: ctx.transaction });
  if (p.refundMinor > 0) {
    if (!p.refundMethod) invalid(ctx, { refundMethod: 'Choose how the money was given back.' });
    checkMethod(ctx, p.refundMethod, 'refundMethod', settings.paymentMethods, flags);
  } else if (p.refundMethod) {
    invalid(ctx, { refundMethod: 'No money was given back.' });
  }
  if (extraPaidMinor > 0) {
    if (!p.extraPaidMethod) invalid(ctx, { extraPaidMethod: 'Choose how the customer paid.' });
    checkMethod(ctx, p.extraPaidMethod, 'extraPaidMethod', settings.paymentMethods, flags);
  } else if (exchange && p.extraPaidMethod) {
    invalid(ctx, { extraPaidMethod: 'Nothing was paid.' });
  }

  // 4. Money back beyond the rules: saved, flagged for the owner (refundCheck):
  // more than was paid for the sale (less earlier refunds), or while debt on
  // the sale was still owed (the debt must be settled first).
  if (p.refundMinor > money.refundableMinor) flags.refundCheck = true;
  if (p.refundMinor > 0 && debtReducedMinor < Math.min(backMinor, money.lotOutstandingMinor)) flags.refundCheck = true;
  // How much went back beyond what was paid for the sale (less earlier refunds),
  // kept with the correction so the owner sees the amount to check, not only the
  // flag. At most THIS correction's own refund: when an earlier refund was
  // already over (what's left to refund is below zero), that excess belongs to
  // the earlier correction and isn't counted twice, so a sale's excesses add up
  // to exactly how much more went back than was paid.
  const refundExcessMinor = Math.min(p.refundMinor, Math.max(0, p.refundMinor - money.refundableMinor));

  // 5. Time flags: after the return period (business days); the phone's clock.
  const at = new Date(p.recordedAt);
  const tz = ctx.business.timezone;
  // Each item's period runs from when the customer got it: the sale, or the exchange it went out in.
  for (const { since } of comingBack) {
    const ageDays = daysBetween(dateIn(tz, new Date(since ?? sale.recordedAt).getTime()), dateIn(tz, at.getTime()));
    if (ageDays > settings.returnPeriodDays) flags.afterReturnPeriod = true;
  }
  flags.clockSkew = clockSkew(ctx, at);
  flags.afterDayClose = await closedWhenArrived(ctx, dateIn(tz, at.getTime()), p.locationId); // BE12

  // 6. Items going out: stock after each one, worked out BEFORE anything is
  // saved, so the correction's own belowZeroOnArrival flag is right. It
  // counts this correction's items coming back to the same shelf (a damaged
  // one comes back and goes straight off again: no change) and earlier items
  // going out in it.
  const placeKey = (productId, sizeId) => `${productId}|${sizeId ?? ''}`;
  const extra = new Map();
  for (const { item, line } of comingBack) {
    if (item.condition !== 'restock') continue; // (sale lines and exchange lines both have productId and sizeId)
    const key = placeKey(line.productId, line.sizeId);
    extra.set(key, (extra.get(key) ?? 0) + item.quantityUnits);
  }
  for (const o of goingOut) {
    const key = placeKey(o.product.id, o.size ? o.size.id : null);
    const place = { productId: o.product.id, sizeId: o.size ? o.size.id : null, locationId: p.locationId };
    const now = await stock.stockOnHand(ctx.s, ctx.transaction, place, {
      plus: { id: o.item.itemId, quantityUnits: (extra.get(key) ?? 0) - o.item.quantityUnits, recordedAt: at, receivedAt: ctx.now },
    });
    extra.set(key, (extra.get(key) ?? 0) - o.item.quantityUnits);
    o.belowZero = now < 0;
    if (o.belowZero) flags.belowZeroOnArrival = true;
  }

  // 7. The receipt number, then the correction, its items and stock movements.
  await registerReceipt(ctx, p.receiptNumber, 'correction', p.correctionId);
  await insertNew(ctx, 'Correction', {
    id: p.correctionId, locationId: p.locationId, deviceId: ctx.device.id, receiptNumber: p.receiptNumber,
    originalSaleId: sale.id, originalSaleRecordedBy: sale.recordedBy, customerId: p.customerId,
    type: p.type, reason: p.reason, note: p.note ?? null, valueInMinor, valueOutMinor, debtReducedMinor,
    refundMinor: p.refundMinor, refundMethod: p.refundMinor > 0 ? p.refundMethod : null, refundExcessMinor,
    keptAsCreditMinor: p.keptAsCreditMinor, noRefundMinor: p.noRefundMinor,
    extraPaidMinor, extraPaidMethod: extraPaidMinor > 0 ? p.extraPaidMethod : null, extraCreditMinor,
    flags, recordedBy: ctx.user.id, recordedAt: at, receivedAt: ctx.now,
  });
  const movement = (movementId, place, quantityUnits, extra) => ({
    id: movementId, locationId: p.locationId, productId: place.productId, sizeId: place.sizeId, quantityUnits,
    correctionId: p.correctionId, recordedBy: ctx.user.id, recordedAt: at, receivedAt: ctx.now, ...extra,
  });
  // Stock after this movement (with what's already saved in this transaction).
  const after = (place, movementId, quantityUnits) => stock.stockOnHand(ctx.s, ctx.transaction, place, {
    plus: { id: movementId, quantityUnits, recordedAt: at, receivedAt: ctx.now },
  });

  for (const { item, line, fromExchange, lineValueMinor } of comingBack) {
    await insertNew(ctx, 'CorrectionItem', {
      id: item.itemId, correctionId: p.correctionId, direction: 'in',
      originalSaleItemId: fromExchange ? null : line.id, originalCorrectionItemId: fromExchange ? line.id : null,
      productId: line.productId, sizeId: line.sizeId ?? null, productName: line.productName, sizeLabel: line.sizeLabel ?? null,
      unit: line.unit, unitLabel: line.unitLabel ?? null, unitScale: line.unitScale, quantityUnits: item.quantityUnits,
      priceMinor: item.priceMinor, lineValueMinor, priceNote: item.priceNote ?? null, condition: item.condition,
    });
    const place = { productId: line.productId, sizeId: line.sizeId ?? null, locationId: p.locationId };
    // Back on the shelf (return_in / exchange_in) ...
    const inType = exchange ? 'exchange_in' : 'return_in';
    const afterIn = await after(place, item.itemId, item.quantityUnits);
    await insertNew(ctx, 'StockMovement', movement(item.itemId, place, item.quantityUnits, { type: inType, flags: { belowZeroOnArrival: afterIn < 0, clockSkew: flags.clockSkew } }));
    ctx.stamp('StockMovement', { id: item.itemId });
    // ... and, if damaged, straight off it again as a removal (Decision 3-9).
    if (item.condition === 'damaged') {
      const afterOut = await after(place, item.removalId, -item.quantityUnits);
      await insertNew(ctx, 'StockMovement', movement(item.removalId, place, -item.quantityUnits, {
        type: 'removal', reason: 'damaged', note: 'Returned damaged', flags: { belowZeroOnArrival: afterOut < 0, clockSkew: flags.clockSkew },
      }));
      ctx.stamp('StockMovement', { id: item.removalId });
    }
  }
  for (const o of goingOut) {
    const { item, product, size } = o;
    await insertNew(ctx, 'CorrectionItem', {
      id: item.itemId, correctionId: p.correctionId, direction: 'out', originalSaleItemId: null,
      productId: product.id, sizeId: size ? size.id : null, productName: product.name, sizeLabel: size ? size.label : null,
      unit: product.unit, unitLabel: product.unitLabel ?? null, unitScale: product.unitScale, quantityUnits: item.quantityUnits,
      priceMinor: item.agreedPriceMinor, lineValueMinor: o.lineTotalMinor, priceNote: item.priceNote ?? null, condition: null,
      productVersion: o.productVersion, sizeVersion: o.sizeVersion, setPriceMinor: o.setPriceMinor, unitCostMinor: o.unitCostMinor,
    });
    // Off the shelf (exchange_out): never refused for short stock, only flagged (worked out in step 6).
    const place = { productId: product.id, sizeId: size ? size.id : null, locationId: p.locationId };
    await insertNew(ctx, 'StockMovement', movement(item.itemId, place, -item.quantityUnits, { type: 'exchange_out', flags: { belowZeroOnArrival: o.belowZero, clockSkew: flags.clockSkew } }));
    ctx.stamp('StockMovement', { id: item.itemId });
  }
  ctx.stamp('Correction', { id: p.correctionId });

  // 8. The customer's debt lots and cached balance, in this transaction: a
  // return part reduces this sale's debt (or becomes credit); an exchange's
  // credit part is a new debt. Only one of the two can happen.
  if (p.customerId) {
    const [event] = debtLots.correctionEvents({
      id: p.correctionId, originalSaleId: sale.id, debtReducedMinor, keptAsCreditMinor: p.keptAsCreditMinor, extraCreditMinor, recordedAt: at,
    });
    if (event) await updateDebts(ctx, p.customerId, event);
  }
  await markMoneyRecorded(ctx);

  return {
    correctionId: p.correctionId, receiptNumber: p.receiptNumber, valueInMinor, valueOutMinor, debtReducedMinor,
    extraPaidMinor, extraCreditMinor, flags: flagsFor(ctx.membership.role, flags),
  };
}

module.exports = {
  correctionCreate: { roles: ['owner', 'manager', 'associate'], schema: correctionSchema, handler: correctionHandler },
};
