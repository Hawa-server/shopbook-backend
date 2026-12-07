// The daily summary on the server (BE12, Epic 6): GET /api/reports/day.
// Read only. The money figures come from THE DAY RULE (dayRule.js), the
// same rule the phone uses offline for Today and Close the day; this adds
// what needs the server's complete records: the day's closes (the latest in
// effect, the earlier ones beneath it), records that arrived after the close,
// price changes to review, the records to check, and the day's stock losses.
//
// Who sees what ("Who sees what" in the server plan): owner and manager
// only; profit, cost and write-offs ("Not taken off profit above") to the
// owner only; flags by role (saleView.flagsFor), so a manager never learns
// a sale was below cost.

const { Op } = require('sequelize');
const { dateIn, startOfDay } = require('../lib/time');
const { daySummary } = require('./dayRule');
const { flagsFor } = require('./saleView');
const stockRule = require('./stockRule');
const stock = require('./stock');
const { VIEWS } = require('../sync/pull');

const num = (v) => (v === null || v === undefined ? null : Number(v));
const iso = (d) => new Date(d).toISOString();

// The flags of `row` that `role` may see and that are set, by name.
const raised = (role, flags) => Object.entries(flagsFor(role, flags)).filter(([, on]) => on).map(([name]) => name);

// The next business date after `date` (YYYY-MM-DD).
function nextDate(date) {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Every record of the business day `date`, read once, as the day rule's
// plain rows (ISO times, numbers). Items coming back in a correction get the
// cost of the line they came from (the owner's profit needs it).
async function loadDay(s, date, timeZone) {
  const from = startOfDay(date, timeZone);
  const to = startOfDay(nextDate(date), timeZone);
  const inDay = { recordedAt: { [Op.gte]: from, [Op.lt]: to } };

  const sales = await s.Sale.findAll({ where: inDay, include: ['items', 'payments'] });
  const corrections = await s.Correction.findAll({ where: inDay, include: ['items'] });
  const repayments = await s.Repayment.findAll({ where: inDay, raw: true });
  const expenses = await s.Expense.findAll({ where: { businessDate: date }, raw: true });
  const openingDebts = await s.OpeningDebt.findAll({ where: inDay, raw: true });
  const debtWriteOffs = await s.DebtWriteOff.findAll({ where: inDay, raw: true });

  // The cost of each item coming back: its sale line's, or its exchange item's.
  const inItems = corrections.flatMap((c) => c.items.filter((i) => i.direction === 'in'));
  const saleLineIds = inItems.map((i) => i.originalSaleItemId).filter(Boolean);
  const exchangeItemIds = inItems.map((i) => i.originalCorrectionItemId).filter(Boolean);
  const costs = new Map();
  if (saleLineIds.length) (await s.SaleItem.findAll({ where: { id: saleLineIds }, attributes: ['id', 'unitCostMinor'], raw: true })).forEach((r) => costs.set(r.id, num(r.unitCostMinor)));
  if (exchangeItemIds.length) (await s.CorrectionItem.findAll({ where: { id: exchangeItemIds }, attributes: ['id', 'unitCostMinor'], raw: true })).forEach((r) => costs.set(r.id, num(r.unitCostMinor)));

  return {
    sales, corrections, repayments, expenses, openingDebts, debtWriteOffs,
    input: {
      sales: sales.map((x) => ({
        recordedBy: x.recordedBy, recordedAt: iso(x.recordedAt), subtotalMinor: num(x.subtotalMinor), creditMinor: num(x.creditMinor),
        payments: x.payments.map((p) => ({ method: p.method, amountMinor: num(p.amountMinor) })),
        items: x.items.map((i) => ({ quantityUnits: i.quantityUnits, unitScale: i.unitScale, lineTotalMinor: num(i.lineTotalMinor), unitCostMinor: num(i.unitCostMinor) })),
      })),
      corrections: corrections.map((c) => ({
        type: c.type, recordedBy: c.recordedBy, recordedAt: iso(c.recordedAt),
        valueInMinor: num(c.valueInMinor), valueOutMinor: num(c.valueOutMinor), refundMinor: num(c.refundMinor), refundMethod: c.refundMethod ?? null,
        noRefundMinor: num(c.noRefundMinor), extraPaidMinor: num(c.extraPaidMinor), extraPaidMethod: c.extraPaidMethod ?? null, extraCreditMinor: num(c.extraCreditMinor),
        items: c.items.map((i) => ({
          direction: i.direction, condition: i.condition ?? null, quantityUnits: i.quantityUnits, unitScale: i.unitScale,
          unitCostMinor: i.direction === 'out' ? num(i.unitCostMinor) : costs.get(i.originalSaleItemId ?? i.originalCorrectionItemId) ?? null,
        })),
      })),
      repayments: repayments.map((r) => ({ recordedBy: r.recordedBy, recordedAt: iso(r.recordedAt), amountMinor: num(r.amountMinor), method: r.method, correctsRepaymentId: r.correctsRepaymentId ?? null })),
      expenses: expenses.map((e) => ({ recordedBy: e.recordedBy, businessDate: e.businessDate, amountMinor: num(e.amountMinor), method: e.method, correctsExpenseId: e.correctsExpenseId ?? null })),
      openingDebts: openingDebts.map((d) => ({ recordedAt: iso(d.recordedAt), amountMinor: num(d.amountMinor), correctsOpeningDebtId: d.correctsOpeningDebtId ?? null })),
      debtWriteOffs: debtWriteOffs.map((w) => ({ recordedAt: iso(w.recordedAt), amountMinor: num(w.amountMinor), correctsDebtWriteOffId: w.correctsDebtWriteOffId ?? null })),
    },
  };
}

// The day's stock losses: removals (with their reason) and counts with the
// difference worked out by the stock rule as the server knows it now.
async function stockOfDay(s, date, timeZone, role) {
  const from = startOfDay(date, timeZone);
  const to = startOfDay(nextDate(date), timeZone);
  const removals = await s.StockMovement.findAll({ where: { type: 'removal', recordedAt: { [Op.gte]: from, [Op.lt]: to } }, order: [['recordedAt', 'ASC'], ['id', 'ASC']], raw: true });
  const counts = await s.StockCount.findAll({ where: { recordedAt: { [Op.gte]: from, [Op.lt]: to } }, order: [['recordedAt', 'ASC'], ['id', 'ASC']], raw: true });
  const countRows = [];
  for (const c of counts) {
    const place = { productId: c.productId, sizeId: c.sizeId ?? null, locationId: c.locationId };
    const key = { id: c.id, countedUnits: c.countedUnits, recordedAt: c.recordedAt, receivedAt: c.receivedAt };
    const { expectedUnits, differenceUnits } = await stock.countResult(s, null, place, key);
    const near = await s.StockMovement.findAll({
      where: { ...place, recordedAt: { [Op.gte]: new Date(c.recordedAt.getTime() - stockRule.CHECK_WINDOW_MS), [Op.lte]: new Date(c.recordedAt.getTime() + stockRule.CHECK_WINDOW_MS) } },
      attributes: ['recordedAt', 'receivedAt'], raw: true,
    });
    countRows.push({
      id: c.id, locationId: c.locationId, productId: c.productId, sizeId: c.sizeId ?? null, countedUnits: c.countedUnits,
      expectedUnits, differenceUnits, needsCheck: stockRule.countNeedsCheck(key, near),
      reason: c.reason ?? null, note: c.note ?? null, recordedBy: c.recordedBy, recordedAt: c.recordedAt,
    });
  }
  return {
    removals: removals.map((m) => ({
      id: m.id, locationId: m.locationId, productId: m.productId, sizeId: m.sizeId ?? null, quantityUnits: m.quantityUnits,
      reason: m.reason ?? null, note: m.note ?? null, correctionId: m.correctionId ?? null, flags: flagsFor(role, m.flags),
      recordedBy: m.recordedBy, recordedAt: m.recordedAt,
    })),
    counts: countRows,
  };
}

// The money one set of records adds to each method (in − out), for
// "records that arrived after closing". Uses the day rule on just them.
function moneyOf(day, input, keep) {
  const part = daySummary({
    ...day, startingCashMinor: null,
    sales: input.sales.filter((_, i) => keep.sales[i]), corrections: input.corrections.filter((_, i) => keep.corrections[i]),
    repayments: input.repayments.filter((_, i) => keep.repayments[i]), expenses: input.expenses.filter((_, i) => keep.expenses[i]),
    openingDebts: [], debtWriteOffs: [],
  });
  return new Map(part.methods.map((m) => [m.method, m.expectedMinor]));
}

// The daily summary of business date `date` for someone with `role`.
async function dayReport(s, { business, date, role, now }) {
  const timeZone = business.timezone;
  const settings = await s.BusinessSettings.findOne({ where: {}, attributes: ['paymentMethods'], raw: true });
  const day = await loadDay(s, date, timeZone);
  const closes = await s.DayClose.findAll({ where: { businessDate: date }, include: ['lines'], order: [['locationId', 'ASC'], ['closeNumber', 'DESC']] });
  // The close in effect: the latest (stage 1 has one shop; with more, each shop's latest).
  const inEffect = closes.length ? closes.reduce((a, b) => (b.closeNumber > a.closeNumber ? b : a)) : null;
  const base = { date, timeZone, paymentMethods: settings.paymentMethods };
  const summary = daySummary({ ...base, ...day.input, startingCashMinor: inEffect ? num(inEffect.startingCashMinor) : null });

  // Each close with, per method, what the server expects NOW (with that close's own starting change).
  const withoutStart = new Map(summary.methods.map((m) => [m.method, m.expectedMinor - m.startingCashMinor]));
  const closeViews = closes.map((c) => {
    const view = VIEWS.dayClose(c, role);
    view.inEffect = inEffect !== null && c.id === inEffect.id;
    view.lines = view.lines.map((l) => {
      const expectedNowMinor = (withoutStart.get(l.method) ?? 0) + (l.method === 'cash' ? (view.startingCashMinor ?? 0) : 0);
      return { ...l, expectedNowMinor, differenceNowMinor: l.countedMinor - expectedNowMinor };
    });
    return view;
  });

  // Records of the day that reached the server after the close in effect.
  let arrivedAfterClose = null;
  if (inEffect) {
    const after = (r) => new Date(r.receivedAt).getTime() > new Date(inEffect.receivedAt).getTime();
    const keep = {
      sales: day.sales.map(after), corrections: day.corrections.map(after), repayments: day.repayments.map(after), expenses: day.expenses.map(after),
    };
    const records = [
      ...day.sales.filter(after).map((r) => ({ type: 'sale', id: r.id, receiptNumber: r.receiptNumber, amountMinor: num(r.subtotalMinor), recordedBy: r.recordedBy, recordedAt: r.recordedAt, receivedAt: r.receivedAt })),
      ...day.corrections.filter(after).map((r) => ({ type: 'correction', id: r.id, receiptNumber: r.receiptNumber, amountMinor: num(r.valueInMinor), recordedBy: r.recordedBy, recordedAt: r.recordedAt, receivedAt: r.receivedAt })),
      ...day.repayments.filter(after).map((r) => ({ type: 'repayment', id: r.id, receiptNumber: r.receiptNumber, amountMinor: num(r.amountMinor), recordedBy: r.recordedBy, recordedAt: r.recordedAt, receivedAt: r.receivedAt })),
      ...day.expenses.filter(after).map((r) => ({ type: 'expense', id: r.id, receiptNumber: null, amountMinor: num(r.amountMinor), recordedBy: r.recordedBy, recordedAt: r.recordedAt, receivedAt: r.receivedAt })),
    ].sort((a, b) => new Date(a.receivedAt) - new Date(b.receivedAt));
    const late = moneyOf(base, day.input, keep);
    const counted = new Map(closeViews.find((c) => c.inEffect).lines.map((l) => [l.method, l.differenceMinor]));
    const methodNames = [...new Set([...late.keys(), ...counted.keys()])];
    arrivedAfterClose = {
      count: records.length,
      methods: methodNames.map((method) => ({ method, lateMinor: late.get(method) ?? 0, closeDifferenceMinor: counted.get(method) ?? null })),
      records,
    };
  }

  // Price changes to review (AC5): sale lines sold at a price other than the set price.
  const priceChanges = day.sales.flatMap((sale) => sale.items
    .filter((i) => num(i.agreedPriceMinor) !== num(i.setPriceMinor))
    .map((i) => ({
      saleId: sale.id, receiptNumber: sale.receiptNumber, itemId: i.id, productId: i.productId, sizeId: i.sizeId ?? null,
      productName: i.productName, sizeLabel: i.sizeLabel ?? null, quantityUnits: i.quantityUnits, unitScale: i.unitScale,
      setPriceMinor: num(i.setPriceMinor), agreedPriceMinor: num(i.agreedPriceMinor), priceNote: i.priceNote ?? null,
      recordedBy: sale.recordedBy, recordedAt: sale.recordedAt,
    })));

  const stockLosses = await stockOfDay(s, date, timeZone, role);

  // Things to check (AC6): every record of the day with a flag this role may see.
  const toCheck = [];
  const add = (type, r, flags, receiptNumber = null, extra = {}) => {
    const names = raised(role, flags);
    if (names.length) toCheck.push({ type, id: r.id, receiptNumber, flags: names, recordedBy: r.recordedBy ?? r.closedBy, recordedAt: r.recordedAt, ...extra });
  };
  day.sales.forEach((r) => add('sale', r, r.flags, r.receiptNumber));
  // A correction carries how much money went back beyond the rules (refundCheck), with its method.
  day.corrections.forEach((r) => add('correction', r, r.flags, r.receiptNumber, {
    refundMinor: num(r.refundMinor), refundMethod: r.refundMethod ?? null, refundExcessMinor: num(r.refundExcessMinor), saleId: r.originalSaleId,
  }));
  day.repayments.forEach((r) => add('repayment', r, r.flags, r.receiptNumber));
  day.expenses.forEach((r) => add('expense', r, r.flags));
  stockLosses.removals.filter((m) => !m.correctionId).forEach((m) => add('stockMovement', m, m.flags));
  closes.forEach((c) => add('dayClose', { id: c.id, closedBy: c.closedBy, recordedAt: c.recordedAt }, c.flags));
  stockLosses.counts.filter((c) => c.needsCheck).forEach((c) => toCheck.push({ type: 'stockCount', id: c.id, receiptNumber: null, flags: ['countCheck'], recordedBy: c.recordedBy, recordedAt: c.recordedAt }));
  toCheck.sort((a, b) => new Date(a.recordedAt) - new Date(b.recordedAt));

  const { profit, writtenOffMinor, ...figures } = summary;
  return {
    date, timezone: timeZone, today: dateIn(timeZone, now) === date,
    ...figures,
    ...(role === 'owner' ? { profit: { ...profit, writtenOffMinor } } : {}),
    closes: closeViews,
    arrivedAfterClose,
    priceChanges,
    toCheck,
    stock: stockLosses,
  };
}

module.exports = { dayReport };
