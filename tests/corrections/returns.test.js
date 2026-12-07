// BE10 Part A: returns (correction.create, type return) through real pushes
// on the test database. Covers the server plan's three worked cases with
// their exact numbers (too much cash back, a second return on the same
// line, a repayment that arrives late), over-returns (saved and flagged,
// owner's decision 19 Nov 2026), damaged items, who may correct which sale,
// the customer rules, the impossible requests that ARE rejected, the flags,
// what each role pulls, the customer history, and the read-only checks.

const { randomUUID } = require('node:crypto');
const db = require('../../src/db');
const { scoped } = require('../../src/services/scoped');
const { checkReceipts, checkBalances } = require('../../src/checks/moneyChecks');
const { checkStock } = require('../../src/checks/stockChecks');
const { checkSequences, checkOperations } = require('../../src/checks/syncChecks');
const { resetDatabase, dbApp, createClock, signUpOwner, signInAgent, signupBody } = require('../helpers/dbApp');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const biz = (businessId) => ({ ...XHR, 'X-Business': businessId });
const T0 = Date.UTC(2026, 10, 20, 9, 0, 0); // 20 Nov 2026, 09:00 UTC (Accra)
const at = (minutes = 0) => new Date(T0 + minutes * 60000).toISOString();

let ctx;
let shop;
beforeAll(async () => {
  await resetDatabase();
  ctx = dbApp({ clock: createClock(T0) });
  shop = await team();
}, 180000);
afterAll(() => db.closeDatabase());

// An owner, a manager and two associates, each with a phone; one product
// (pairs at GH₵ 100.00) with plenty of stock.
async function team() {
  const { agent, res } = await signUpOwner(ctx.app, ctx.config);
  const businessId = res.body.businesses[0].id;
  const device = await agent.registerIn(businessId);
  const owner = { phone: agent, businessId, userId: res.body.user.id, deviceId: device.deviceId, code: device.deviceCode, next: 1 };
  const location = await db.getModels().Location.findOne({ where: { businessId } });
  const productId = randomUUID();
  await push(owner, [
    op('product.upsert', { productId, baseVersion: null, fields: { name: 'Return sandal', type: 'other', unit: 'pair', retailMinor: 10000, costMinor: 6000 } }),
    op('stock.create', { movementId: randomUUID(), type: 'opening', locationId: location.id, productId, sizeId: null, quantityUnits: 100, recordedAt: at(-60) }),
  ]);
  return {
    owner, manager: await staff(owner, 'manager'), associate: await staff(owner, 'associate'), associateB: await staff(owner, 'associate'),
    businessId, locationId: location.id, productId,
  };
}

// A staff member with their own phone.
async function staff(o, role) {
  const phoneNumber = signupBody().phone;
  const added = await o.phone.post('/api/team').set(biz(o.businessId)).send({ name: `A ${role}`, phone: phoneNumber, role });
  const { agent, res } = await signInAgent(ctx.app, ctx.config, phoneNumber, added.body.temporaryPassword);
  await agent.post('/api/auth/change-password').set(XHR).send({ currentPassword: added.body.temporaryPassword, newPassword: `${role}-pass-2026` });
  agent.setPassword(`${role}-pass-2026`);
  await agent.post('/api/auth/accept-terms').set(XHR).send({ version: '1' });
  const device = await agent.registerIn(o.businessId);
  return { phone: agent, businessId: o.businessId, deviceId: device.deviceId, code: device.deviceCode, userId: res.body.user.id, next: 1 };
}

function push(who, ops) { return who.phone.post('/api/sync/push').set(biz(who.businessId)).send({ deviceId: who.deviceId, operations: ops }); }
function op(type, payload) { return { opId: randomUUID(), type, recordedOnline: false, payload }; }
const one = async (who, operation) => (await push(who, [operation])).body.results[0];
const s = () => scoped({ business: { id: shop.businessId } }, db.getModels());
const receipt = (who) => `${who.code}-${String(who.next++).padStart(4, '0')}`;
const balanceOf = async (id) => Number((await s().Customer.findOne({ where: { id } })).balanceMinor);

async function customer(who = shop.owner) {
  const customerId = randomUUID();
  expect((await one(who, op('customer.upsert', { customerId, baseVersion: null, fields: { name: `Customer ${customerId.slice(0, 5)}` } }))).status).toBe('saved');
  return customerId;
}

// A sale of `pairs` at GH₵ 100.00 with `cash` paid now and the rest on credit.
async function sale(who, { customerId = null, pairs = 2, cash = 0, recordedAt = at() } = {}) {
  const saleId = randomUUID();
  const itemId = randomUUID();
  const total = pairs * 10000;
  const res = await one(who, op('sale.create', {
    saleId, receiptNumber: receipt(who), locationId: shop.locationId, customerId, priceType: 'retail',
    items: [{ itemId, productId: shop.productId, sizeId: null, quantityUnits: pairs, productVersion: 1, setPriceMinor: 10000, agreedPriceMinor: 10000, lineTotalMinor: total }],
    payments: cash > 0 ? [{ paymentId: randomUUID(), method: 'cash', amountMinor: cash }] : [],
    subtotalMinor: total, paidMinor: cash, creditMinor: total - cash, recordedAt,
  }));
  expect(res.status).toBe('saved');
  return { saleId, itemId };
}

// A return of `pairs` from a sale line. `split`: refund, kept as credit and
// no refund (the debt part is what's left, sent as the server will work it out).
function returnOp(who, { saleId, itemId, customerId = null, pairs = 1, price = 10000, refund = 0, method = 'cash', kept = 0, noRefund = 0, note = null, condition = 'restock', recordedAt = at(5), extra = {}, itemExtra = {} }) {
  const valueIn = pairs * price;
  return op('correction.create', {
    correctionId: randomUUID(), type: 'return', receiptNumber: receipt(who), locationId: shop.locationId, saleId, customerId,
    reason: 'wrong_size', note,
    items: [{ itemId: randomUUID(), saleItemId: itemId, quantityUnits: pairs, priceMinor: price, condition, ...(condition === 'damaged' ? { removalId: randomUUID() } : {}), ...itemExtra }],
    valueInMinor: valueIn, debtReducedMinor: valueIn - refund - kept - noRefund, refundMinor: refund, refundMethod: refund > 0 ? method : null,
    keptAsCreditMinor: kept, noRefundMinor: noRefund, recordedAt, ...extra,
  });
}
const correctionRow = (id) => s().Correction.findOne({ where: { id } });

describe("the server plan's worked cases (exact numbers)", () => {
  test('1. too much cash back: saved as recorded, the debt stays owed, refundCheck flagged', async () => {
    const c = await customer();
    const { saleId, itemId } = await sale(shop.owner, { customerId: c, pairs: 2, cash: 10000 }); // GH₵ 200: 100 cash, 100 credit
    const res = await one(shop.owner, returnOp(shop.owner, { saleId, itemId, customerId: c, pairs: 2, refund: 20000 }));
    expect(res).toMatchObject({ status: 'saved', result: { valueInMinor: 20000, debtReducedMinor: 0, flags: { refundCheck: true, overReturn: false } } });
    expect(await balanceOf(c)).toBe(10000); // GH₵ 100.00 still owed, no credit created
    expect(await s().CreditLot.count({ where: { customerId: c } })).toBe(0);
  });

  test('2. a second return on the same line; a third (more than sold) is saved and flagged overReturn', async () => {
    const c = await customer();
    const { saleId, itemId } = await sale(shop.owner, { customerId: c, pairs: 2, cash: 10000 });
    const first = await one(shop.owner, returnOp(shop.owner, { saleId, itemId, customerId: c, pairs: 1 })); // debt part 100
    expect(first.result).toMatchObject({ debtReducedMinor: 10000, flags: { refundCheck: false, overReturn: false } });
    expect(await balanceOf(c)).toBe(0);
    const second = await one(shop.owner, returnOp(shop.owner, { saleId, itemId, customerId: c, pairs: 1, refund: 10000, recordedAt: at(6) }));
    expect(second.result).toMatchObject({ debtReducedMinor: 0, flags: { refundCheck: false, overReturn: false } }); // GH₵ 100 cash was paid, none refunded yet
    const third = await one(shop.owner, returnOp(shop.owner, { saleId, itemId, customerId: c, pairs: 1, noRefund: 10000, note: 'Customer brought back a third pair', recordedAt: at(7) }));
    expect(third).toMatchObject({ status: 'saved', result: { flags: { overReturn: true } } });
    expect(await balanceOf(c)).toBe(0);
  });

  test('3. a repayment that arrives late: the return\'s debt part becomes credit (balance −100), no refundCheck', async () => {
    const c = await customer();
    const { saleId, itemId } = await sale(shop.owner, { customerId: c, pairs: 2, cash: 10000, recordedAt: at(-120) }); // 07:00
    // 11:00 on phone A: full return, debt part 100, GH₵ 100 cash back.
    const ret = await one(shop.owner, returnOp(shop.owner, { saleId, itemId, customerId: c, pairs: 2, refund: 10000, recordedAt: at(120) }));
    expect(ret.result.flags.refundCheck).toBe(false);
    expect(await balanceOf(c)).toBe(0);
    // 10:00 on phone B (offline), arriving afterwards.
    expect((await one(shop.manager, op('repayment.create', { repaymentId: randomUUID(), receiptNumber: receipt(shop.manager), customerId: c, amountMinor: 10000, method: 'cash', recordedAt: at(60) }))).status).toBe('saved');
    expect(await balanceOf(c)).toBe(-10000); // "Shop owes the customer GH₵ 100.00"
    const credit = await s().CreditLot.findAll({ where: { customerId: c }, raw: true });
    expect(credit.map((l) => [l.sourceType, Number(l.remainingMinor)])).toEqual([['return_excess', 10000]]);
  });
});

describe('stock, damaged items and over-returns', () => {
  test('back in stock is a return_in; damaged is a return_in and a damaged removal in the same correction', async () => {
    const { saleId, itemId } = await sale(shop.owner, { pairs: 3, cash: 30000 });
    const restock = returnOp(shop.owner, { saleId, itemId, pairs: 1, refund: 10000 });
    await one(shop.owner, restock);
    const damaged = returnOp(shop.owner, { saleId, itemId, pairs: 1, refund: 10000, condition: 'damaged', recordedAt: at(6) });
    expect((await one(shop.owner, damaged)).status).toBe('saved');
    const moves = await s().StockMovement.findAll({ where: { correctionId: [restock.payload.correctionId, damaged.payload.correctionId] }, raw: true });
    expect(moves.map((m) => [m.type, m.quantityUnits, m.reason]).sort()).toEqual([['removal', -1, 'damaged'], ['return_in', 1, null], ['return_in', 1, null]]);
  });

  test('two phones return the same item at the same moment: both saved, exactly one flagged overReturn', async () => {
    const { saleId, itemId } = await sale(shop.owner, { pairs: 1, cash: 10000 });
    const a = returnOp(shop.owner, { saleId, itemId, pairs: 1, refund: 10000 });
    const b = returnOp(shop.manager, { saleId, itemId, pairs: 1, refund: 10000, recordedAt: at(6) });
    const [ra, rb] = await Promise.all([one(shop.owner, a), one(shop.manager, b)]);
    expect([ra.status, rb.status]).toEqual(['saved', 'saved']);
    expect([ra.result.flags.overReturn, rb.result.flags.overReturn].filter(Boolean)).toHaveLength(1);
    // The second one's cash back is also more than was paid for the sale.
    const flagged = ra.result.flags.overReturn ? ra : rb;
    expect(flagged.result.flags.refundCheck).toBe(true);
  });
});

describe('who may correct which sale (Decision 3-4)', () => {
  test("an associate corrects their own sale; another person's sale is FORBIDDEN; owner and manager correct any", async () => {
    const own = await sale(shop.associate, { pairs: 2, cash: 20000 });
    expect((await one(shop.associate, returnOp(shop.associate, { ...own, pairs: 1, refund: 10000 }))).status).toBe('saved');
    const theirs = await sale(shop.associateB, { pairs: 2, cash: 20000 });
    expect(await one(shop.associate, returnOp(shop.associate, { ...theirs, pairs: 1, refund: 10000 }))).toMatchObject({ status: 'rejected', error: { code: 'FORBIDDEN' } });
    expect((await one(shop.manager, returnOp(shop.manager, { ...theirs, pairs: 1, refund: 10000 }))).status).toBe('saved');
  });
});

describe('customers on a correction', () => {
  test("a sale with a customer must use the same one; a paid-in-full sale without one may name a customer for credit", async () => {
    const c = await customer();
    const withCustomer = await sale(shop.owner, { customerId: c, pairs: 1, cash: 10000 });
    expect(await one(shop.owner, returnOp(shop.owner, { ...withCustomer, customerId: null, refund: 10000 })))
      .toMatchObject({ status: 'rejected', error: { code: 'VALIDATION_FAILED', fields: { customerId: expect.any(String) } } });

    const cashSale = await sale(shop.owner, { pairs: 1, cash: 10000 });
    const kept = await one(shop.owner, returnOp(shop.owner, { ...cashSale, customerId: c, kept: 10000 }));
    expect(kept.status).toBe('saved');
    expect(await balanceOf(c)).toBe(-10000); // in credit for her next purchase
    // Without a customer there's nobody to keep credit for.
    const another = await sale(shop.owner, { pairs: 1, cash: 10000 });
    expect((await one(shop.owner, returnOp(shop.owner, { ...another, kept: 10000 }))).error.code).toBe('VALIDATION_FAILED');
  });

  test('a debt part on a sale that had no debt is impossible', async () => {
    const cashSale = await sale(shop.owner, { pairs: 1, cash: 10000 });
    const c = await customer();
    expect(await one(shop.owner, returnOp(shop.owner, { ...cashSale, customerId: c }))) // all 100 as "debt reduced"
      .toMatchObject({ status: 'rejected', error: { code: 'VALIDATION_FAILED', fields: { debtReducedMinor: expect.any(String) } } });
  });
});

describe('impossible requests are rejected (and store nothing)', () => {
  test.each([
    ['a value above the price it was sold at', { price: 10001, refund: 10001 }, 'VALIDATION_FAILED'],
    ['a lower value without a note', { price: 8000, refund: 8000 }, 'VALIDATION_FAILED'],
    ['no refund without a note', { noRefund: 10000 }, 'VALIDATION_FAILED'],
    ['money back with an unknown method', { refund: 10000, method: 'gold' }, 'PAYMENT_METHOD_UNKNOWN'],
    ['figures that don\'t add up', { refund: 10000, extra: { valueInMinor: 9999 } }, 'CORRECTION_TOTALS_MISMATCH'],
    ['parts more than the value', { refund: 10000, extra: { keptAsCreditMinor: 5000, debtReducedMinor: 0 } }, 'CORRECTION_TOTALS_MISMATCH'],
    ['a damaged item without its removal ID', { refund: 10000, condition: 'damaged', itemExtra: { removalId: null } }, 'VALIDATION_FAILED'],
  ])('%s', async (_label, options, code) => {
    const theSale = await sale(shop.owner, { pairs: 1, cash: 10000 });
    const before = await s().Correction.count();
    expect(await one(shop.owner, returnOp(shop.owner, { ...theSale, ...options }))).toMatchObject({ status: 'rejected', error: { code } });
    expect(await s().Correction.count()).toBe(before);
  });

  test("a line of another sale is NOT_FOUND", async () => {
    const a = await sale(shop.owner, { pairs: 1, cash: 10000 });
    const b = await sale(shop.owner, { pairs: 1, cash: 10000 });
    expect((await one(shop.owner, returnOp(shop.owner, { saleId: a.saleId, itemId: b.itemId, refund: 10000 }))).error.code).toBe('NOT_FOUND');
  });
});

describe('flags', () => {
  test('a lower value with a note is fine; after the return period and a switched-off method are flagged', async () => {
    const old = await sale(shop.owner, { pairs: 1, cash: 10000, recordedAt: at(-8 * 24 * 60) }); // 8 days ago (period 7)
    const late = await one(shop.owner, returnOp(shop.owner, { ...old, price: 8000, refund: 8000, itemExtra: { priceNote: 'Worn' } }));
    expect(late).toMatchObject({ status: 'saved', result: { flags: { afterReturnPeriod: true } } });

    const settings = await s().BusinessSettings.findOne({ where: {} });
    await one(shop.owner, op('settings.update', { baseVersion: settings.version, changes: { paymentMethods: ['cash'] } }));
    const recent = await sale(shop.owner, { pairs: 1, cash: 10000 });
    const momo = await one(shop.owner, returnOp(shop.owner, { ...recent, refund: 10000, method: 'mobile_money' }));
    expect(momo).toMatchObject({ status: 'saved', result: { flags: { methodDisabled: true, afterReturnPeriod: false } } });
    const now = await s().BusinessSettings.findOne({ where: {} });
    await one(shop.owner, op('settings.update', { baseVersion: now.version, changes: { paymentMethods: ['cash', 'mobile_money'] } }));
  });

  test('the same correction pushed twice is saved once; the receipt number is used once', async () => {
    const theSale = await sale(shop.owner, { pairs: 1, cash: 10000 });
    const operation = returnOp(shop.owner, { ...theSale, refund: 10000 });
    const [a, b] = (await push(shop.owner, [operation, operation])).body.results;
    expect([a.status, b.status]).toEqual(['saved', 'duplicate']);
    const reused = returnOp(shop.owner, { ...theSale, refund: 0, noRefund: 10000, note: 'x' });
    reused.payload.receiptNumber = operation.payload.receiptNumber;
    expect((await one(shop.owner, reused)).error.code).toBe('RECEIPT_NUMBER_TAKEN');
  });
});

describe('refundExcessMinor: how much went back beyond the rules (refundCheck)', () => {
  test('money back over what was paid for the sale keeps the excess; within it keeps 0', async () => {
    const c = await customer();
    const owed = await sale(shop.owner, { customerId: c, pairs: 2, cash: 10000 }); // GH₵ 200: 100 paid, 100 on credit
    const over = await one(shop.owner, returnOp(shop.owner, { ...owed, customerId: c, pairs: 2, refund: 15000 })); // 150 back, 50 off the debt
    expect(over).toMatchObject({ status: 'saved', result: { flags: { refundCheck: true } } });
    expect(Number((await correctionRow(over.result.correctionId)).refundExcessMinor)).toBe(5000); // 150 back − 100 paid
    const paidInFull = await sale(shop.owner, { pairs: 2, cash: 20000 });
    const fine = await one(shop.owner, returnOp(shop.owner, { ...paidInFull, pairs: 1, refund: 10000 }));
    expect(fine.result.flags.refundCheck).toBe(false);
    expect(Number((await correctionRow(fine.result.correctionId)).refundExcessMinor)).toBe(0);
  });

  test('a later over-refund on the same sale counts only its own refund (the excesses add up to the true total)', async () => {
    const paid = await sale(shop.owner, { pairs: 1, cash: 10000 }); // GH₵ 100 paid
    const first = await one(shop.owner, returnOp(shop.owner, { ...paid, pairs: 1, refund: 10000 }));
    expect(Number((await correctionRow(first.result.correctionId)).refundExcessMinor)).toBe(0);
    const second = await one(shop.owner, returnOp(shop.owner, { ...paid, pairs: 1, refund: 10000, recordedAt: at(6) })); // two phones returned it offline
    expect(second.result.flags).toMatchObject({ overReturn: true, refundCheck: true });
    expect(Number((await correctionRow(second.result.correctionId)).refundExcessMinor)).toBe(10000);
    const third = await one(shop.owner, returnOp(shop.owner, { ...paid, pairs: 1, refund: 10000, recordedAt: at(7) }));
    expect(Number((await correctionRow(third.result.correctionId)).refundExcessMinor)).toBe(10000); // not 20000: the second's 100 isn't counted again
  });

  test('owner and manager receive refundExcessMinor in the correction row; an associate never does', async () => {
    const own = await sale(shop.associate, { pairs: 1, cash: 10000 });
    await one(shop.associate, returnOp(shop.associate, { ...own, pairs: 1, refund: 10000 }));
    const back = await one(shop.associate, returnOp(shop.associate, { ...own, pairs: 1, refund: 10000, recordedAt: at(8) }));
    expect(back.status).toBe('saved');
    const rowOf = async (who) => (await who.phone.get('/api/sync/pull?since=0&limit=500').set(biz(who.businessId))).body.rows
      .find((r) => r.type === 'correction' && r.data.id === back.result.correctionId).data;
    expect((await rowOf(shop.owner)).refundExcessMinor).toBe(10000);
    expect((await rowOf(shop.manager)).refundExcessMinor).toBe(10000);
    expect(await rowOf(shop.associate)).not.toHaveProperty('refundExcessMinor');
  });
});

describe('what each role pulls, and the history', () => {
  test('owner and manager get every correction (with flags); an associate only theirs or of their own sales, without the owner-only flags', async () => {
    const mine = await sale(shop.associate, { pairs: 2, cash: 20000 });
    const byManagerOnMine = returnOp(shop.manager, { ...mine, pairs: 1, refund: 10000 });
    await one(shop.manager, byManagerOnMine);
    const others = await sale(shop.associateB, { pairs: 2, cash: 20000 });
    const byManagerOnOthers = returnOp(shop.manager, { ...others, pairs: 1, refund: 10000 });
    await one(shop.manager, byManagerOnOthers);

    const rowsOf = async (who) => (await who.phone.get('/api/sync/pull?since=0&limit=500').set(biz(who.businessId))).body.rows.filter((r) => r.type === 'correction');
    const managerIds = (await rowsOf(shop.manager)).map((r) => r.data.id);
    expect(managerIds).toEqual(expect.arrayContaining([byManagerOnMine.payload.correctionId, byManagerOnOthers.payload.correctionId]));
    const assoc = await rowsOf(shop.associate);
    const assocIds = assoc.map((r) => r.data.id);
    expect(assocIds).toContain(byManagerOnMine.payload.correctionId); // corrects their own sale
    expect(assocIds).not.toContain(byManagerOnOthers.payload.correctionId); // someone else's sale, recorded by someone else
    for (const r of assoc) {
      expect(Object.keys(r.data.flags).filter((f) => !['clockSkew'].includes(f))).toEqual([]);
      for (const i of r.data.items) expect(i).not.toHaveProperty('unitCostMinor');
    }
    const ownerRow = (await rowsOf(shop.owner)).find((r) => r.data.id === byManagerOnMine.payload.correctionId);
    expect(ownerRow.data).toMatchObject({ type: 'return', originalSaleId: mine.saleId, refundMinor: 10000, refundMethod: 'cash', items: [expect.objectContaining({ direction: 'in', condition: 'restock' })] });
    expect(Object.keys(ownerRow.data.flags)).toEqual(expect.arrayContaining(['overReturn', 'refundCheck', 'afterReturnPeriod']));
  });

  test("the customer's history shows the return with the balance after it", async () => {
    const c = await customer();
    const theSale = await sale(shop.owner, { customerId: c, pairs: 2 }); // all on credit: 200
    await one(shop.owner, returnOp(shop.owner, { ...theSale, customerId: c, pairs: 1 })); // debt part 100
    const res = await shop.owner.phone.get(`/api/customers/${c}/history`).set(biz(shop.businessId));
    expect(res.body.balanceMinor).toBe(10000);
    expect(res.body.entries[0]).toMatchObject({ type: 'return', balanceChangeMinor: -10000, balanceAfterMinor: 10000, saleId: theSale.saleId });
  });
});

describe('afterwards', () => {
  test('check:receipts, check:balances, check:stock, check:sequences and check:operations find nothing wrong', async () => {
    const sequelize = db.getSequelize();
    expect(await checkReceipts(sequelize)).toEqual([]);
    expect(await checkBalances(sequelize)).toEqual([]);
    expect(await checkStock(sequelize)).toEqual([]);
    expect(await checkSequences(sequelize)).toEqual([]);
    expect(await checkOperations(sequelize)).toEqual([]);
  });
});
