// BE12: the daily summary and closing the day (Epic 6) through real pushes,
// pulls and GET /api/reports/day on the test database. Covers: the day's
// figures against a hand calculation (sales, money per method, credit,
// collected, refunds, expenses, profit for the owner only), closing the day
// (who, which days, reasons for a difference, the "Change I started with"),
// closing again, two closes at once (both kept, the second flagged),
// records arriving after the close (flagged; listed with their money), price
// changes, things to check by role, what each role pulls, and past days.

const { randomUUID } = require('node:crypto');
const db = require('../../src/db');
const { scoped } = require('../../src/services/scoped');
const { checkSequences, checkOperations } = require('../../src/checks/syncChecks');
const { checkBalances, checkReceipts } = require('../../src/checks/moneyChecks');
const { resetDatabase, dbApp, createClock, signUpOwner, signInAgent, signupBody } = require('../helpers/dbApp');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const biz = (businessId) => ({ ...XHR, 'X-Business': businessId });
const T0 = Date.UTC(2026, 11, 1, 18, 0, 0); // 1 Dec 2026, 18:00 (Accra): closing time
const DAY = '2026-12-01';
const at = (hour, minute = 0) => new Date(Date.UTC(2026, 11, 1, hour, minute)).toISOString();

let ctx;
let shop;
let clock;
beforeAll(async () => {
  await resetDatabase();
  clock = createClock(T0);
  ctx = dbApp({ clock });
  const { agent, res } = await signUpOwner(ctx.app, ctx.config);
  const businessId = res.body.businesses[0].id;
  const device = await agent.registerIn(businessId);
  const owner = { phone: agent, businessId, userId: res.body.user.id, deviceId: device.deviceId, code: device.deviceCode, next: 1 };
  const locationId = (await db.getModels().Location.findOne({ where: { businessId } })).id;
  const productId = randomUUID();
  await push(owner, [
    op('product.upsert', { productId, baseVersion: null, fields: { name: 'Day sandal', type: 'other', unit: 'pair', retailMinor: 10000, costMinor: 6000 } }),
    op('stock.create', { movementId: randomUUID(), type: 'opening', locationId, productId, sizeId: null, quantityUnits: 100, recordedAt: at(7) }),
  ]);
  shop = { owner, businessId, locationId, productId };
  shop.manager = await staff(owner, 'manager');
  shop.associate = await staff(owner, 'associate');
}, 180000);
afterAll(() => db.closeDatabase());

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
const report = (who, date = DAY) => who.phone.get(`/api/reports/day?date=${date}`).set(biz(who.businessId));
const pullRows = async (who, type) => (await who.phone.get('/api/sync/pull?since=0&limit=500').set(biz(who.businessId))).body.rows.filter((r) => r.type === type).map((r) => r.data);

// A sale of `pairs` at `price` each (set price GH₵ 100.00), paid `paid` by `method`, the rest on credit.
function saleOp(who, { pairs = 1, price = 10000, paid = pairs * price, method = 'cash', customerId = null, recordedAt = at(9) } = {}) {
  const total = pairs * price;
  return op('sale.create', {
    saleId: randomUUID(), receiptNumber: receipt(who), locationId: shop.locationId, customerId, priceType: 'retail',
    items: [{ itemId: randomUUID(), productId: shop.productId, sizeId: null, quantityUnits: pairs, productVersion: 1, setPriceMinor: 10000, agreedPriceMinor: price, lineTotalMinor: total, ...(price !== 10000 ? { priceNote: 'Bargained' } : {}) }],
    payments: paid > 0 ? [{ paymentId: randomUUID(), method, amountMinor: paid }] : [],
    subtotalMinor: total, paidMinor: paid, creditMinor: total - paid, recordedAt,
  });
}
// A close of DAY: `lines` [{ method, expectedMinor, countedMinor, … }].
const closeOp = (fields = {}) => op('dayClose.create', {
  dayCloseId: randomUUID(), locationId: shop.locationId, businessDate: DAY, startingCashMinor: null,
  lines: [{ method: 'cash', expectedMinor: 0, countedMinor: 0 }], recordedAt: at(18), ...fields,
});

describe('a day, worked out by hand', () => {
  let customerId;
  let ownerSale;
  test('the day: three sales (cash, MoMo at a changed price, credit), a repayment, an expense, a return', async () => {
    customerId = randomUUID();
    expect((await one(shop.manager, op('customer.upsert', { customerId, baseVersion: null, fields: { name: 'Ama' } }))).status).toBe('saved');
    ownerSale = saleOp(shop.owner, { pairs: 2, recordedAt: at(9) }); // 2 × 100 cash: profit 2 × 40
    const results = await push(shop.owner, [ownerSale]);
    expect(results.body.results[0].status).toBe('saved');
    expect((await one(shop.associate, saleOp(shop.associate, { price: 9000, method: 'mobile_money', recordedAt: at(10) }))).status).toBe('saved'); // 90 MoMo: profit 30
    expect((await one(shop.manager, saleOp(shop.manager, { paid: 0, customerId, recordedAt: at(11) }))).status).toBe('saved'); // 100 credit: profit 40
    expect((await one(shop.associate, op('repayment.create', { repaymentId: randomUUID(), receiptNumber: receipt(shop.associate), customerId, amountMinor: 5000, method: 'cash', recordedAt: at(12) }))).status).toBe('saved');
    expect((await one(shop.manager, op('expense.create', { expenseId: randomUUID(), locationId: shop.locationId, description: 'Porters', amountMinor: 1500, method: 'cash', recordedAt: at(13) }))).status).toBe('saved');
    const back = op('correction.create', {
      correctionId: randomUUID(), type: 'return', receiptNumber: receipt(shop.owner), locationId: shop.locationId, saleId: ownerSale.payload.saleId, customerId: null,
      reason: 'wrong_size', note: null, items: [{ itemId: randomUUID(), saleItemId: ownerSale.payload.items[0].itemId, quantityUnits: 1, priceMinor: 10000, condition: 'restock' }],
      valueInMinor: 10000, debtReducedMinor: 0, refundMinor: 10000, refundMethod: 'cash', keptAsCreditMinor: 0, noRefundMinor: 0, recordedAt: at(14),
    });
    expect((await one(shop.owner, back)).status).toBe('saved'); // 100 back in cash: profit −100 + 60
  });

  test("the owner's report matches the hand calculation", async () => {
    const res = await report(shop.owner);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      date: DAY, timezone: 'Africa/Accra', today: true,
      salesCount: 3, salesMinor: 39000, creditGivenMinor: 10000, collectedMinor: 5000, refundsMinor: 10000, expensesMinor: 1500, broughtForwardMinor: 0,
      profit: { salesProfitMinor: 15000, correctionsMinor: -4000, expensesMinor: 1500, profitMinor: 9500, incomplete: false, writtenOffMinor: 0 },
      closes: [], arrivedAfterClose: null,
    });
    const cash = res.body.methods.find((m) => m.method === 'cash');
    expect(cash).toEqual({ method: 'cash', startingCashMinor: 0, salesMinor: 20000, collectedMinor: 5000, extraPaidMinor: 0, refundsMinor: 10000, expensesMinor: 1500, expectedMinor: 13500 });
    expect(res.body.methods.find((m) => m.method === 'mobile_money').expectedMinor).toBe(9000);
    const associate = res.body.byPerson.find((p) => p.userId === shop.associate.userId);
    expect(associate).toMatchObject({ salesCount: 1, salesMinor: 9000, collectedMinor: 5000, methods: [{ method: 'cash', inMinor: 5000, outMinor: 0 }, { method: 'mobile_money', inMinor: 9000, outMinor: 0 }] });
    expect(res.body.priceChanges).toEqual([expect.objectContaining({ setPriceMinor: 10000, agreedPriceMinor: 9000, priceNote: 'Bargained', recordedBy: shop.associate.userId })]);
  });

  test("a manager's report has the same figures and no profit, cost or write-offs", async () => {
    const res = await report(shop.manager);
    expect(res.status).toBe(200);
    expect(res.body.salesMinor).toBe(39000);
    expect(res.body).not.toHaveProperty('profit');
    expect(res.body).not.toHaveProperty('writtenOffMinor');
    expect(JSON.stringify(res.body)).not.toMatch(/cost|Cost|profit/);
  });

  test('a sales associate gets FORBIDDEN (their Today is built on the phone from their own records)', async () => {
    expect((await report(shop.associate)).body.error.code).toBe('FORBIDDEN');
  });

  test('the manager closes the day with change to start with; a cash difference needs a reason', async () => {
    const lines = [{ method: 'cash', expectedMinor: 15500, countedMinor: 15000 }, { method: 'mobile_money', expectedMinor: 9000, countedMinor: 9000 }];
    expect(await one(shop.manager, closeOp({ startingCashMinor: 2000, lines })))
      .toMatchObject({ status: 'rejected', error: { code: 'VALIDATION_FAILED', fields: { 'lines.0.differenceReason': expect.any(String) } } });
    lines[0].differenceReason = 'wrong_change';
    const res = await one(shop.manager, closeOp({ startingCashMinor: 2000, lines }));
    expect(res).toMatchObject({ status: 'saved', result: { closeNumber: 1, replacesDayCloseId: null, flags: { closedTwice: false, clockSkew: false } } });
    const day = (await report(shop.owner)).body;
    expect(day.methods.find((m) => m.method === 'cash')).toMatchObject({ startingCashMinor: 2000, expectedMinor: 15500 });
    expect(day.closes).toHaveLength(1);
    expect(day.closes[0]).toMatchObject({ inEffect: true, closeNumber: 1, startingCashMinor: 2000 });
    expect(day.closes[0].lines.find((l) => l.method === 'cash')).toMatchObject({ expectedMinor: 15500, countedMinor: 15000, differenceMinor: -500, differenceReason: 'wrong_change', expectedNowMinor: 15500, differenceNowMinor: -500 });
    expect(day.arrivedAfterClose).toEqual({ count: 0, methods: expect.any(Array), records: [] });
  });

  test("a sale of the day arriving after the close: flagged afterDayClose, listed with its money; below cost only in the owner's things to check", async () => {
    clock.advance(60000); // a minute after the close
    const late = saleOp(shop.associate, { price: 3000, recordedAt: at(15) }); // made at 15:00 offline, arrives after the close
    const res = await one(shop.associate, late);
    expect(res.status).toBe('saved');
    expect(res.result.flags).not.toHaveProperty('afterDayClose'); // owner and manager only
    expect((await s().Sale.findOne({ where: { id: late.payload.saleId } })).flags).toMatchObject({ afterDayClose: true, belowCost: true });

    const owner = (await report(shop.owner)).body;
    expect(owner.arrivedAfterClose).toMatchObject({ count: 1, records: [{ type: 'sale', id: late.payload.saleId, amountMinor: 3000 }] });
    expect(owner.arrivedAfterClose.methods.find((m) => m.method === 'cash')).toEqual({ method: 'cash', lateMinor: 3000, closeDifferenceMinor: -500 });
    expect(owner.methods.find((m) => m.method === 'cash').expectedMinor).toBe(18500);
    expect(owner.closes[0].lines.find((l) => l.method === 'cash')).toMatchObject({ expectedMinor: 15500, expectedNowMinor: 18500, differenceNowMinor: -3500 });
    expect(owner.profit.profitMinor).toBe(6500); // 9500 + (3000 − 6000)
    expect(owner.toCheck.find((c) => c.id === late.payload.saleId).flags.sort()).toEqual(['afterDayClose', 'belowCost']);

    const manager = (await report(shop.manager)).body;
    expect(manager.toCheck.find((c) => c.id === late.payload.saleId).flags).toEqual(['afterDayClose']);
  });

  test('an expense and a repayment of the closed day are flagged too', async () => {
    const e = await one(shop.owner, op('expense.create', { expenseId: randomUUID(), locationId: shop.locationId, description: 'Food', amountMinor: 500, method: 'cash', recordedAt: at(16) }));
    expect(e.result.flags.afterDayClose).toBe(true);
    const r = await one(shop.owner, op('repayment.create', { repaymentId: randomUUID(), receiptNumber: receipt(shop.owner), customerId, amountMinor: 1000, method: 'cash', recordedAt: at(16) }));
    expect(r.result.flags.afterDayClose).toBe(true);
  });
});

describe('closing again and two closes at once', () => {
  let first;
  test('a close without naming the close in effect (another phone closed first): kept as the next close, flagged closedTwice', async () => {
    first = (await s().DayClose.findOne({ where: { businessDate: DAY, closeNumber: 1 } })).id;
    const res = await one(shop.owner, closeOp());
    expect(res).toMatchObject({ status: 'saved', result: { closeNumber: 2, replacesDayCloseId: first, flags: { closedTwice: true } } });
  });

  test('closing again names the close in effect and gives a reason: the next number, not flagged', async () => {
    const second = (await s().DayClose.findOne({ where: { businessDate: DAY, closeNumber: 2 } })).id;
    const res = await one(shop.manager, closeOp({ replacesDayCloseId: second, replaceReason: 'Counted the drawer again' }));
    expect(res).toMatchObject({ status: 'saved', result: { closeNumber: 3, replacesDayCloseId: second, flags: { closedTwice: false } } });
  });

  test('naming an older close (two "close again" offline): saved as the next close and flagged', async () => {
    const res = await one(shop.owner, closeOp({ replacesDayCloseId: first, replaceReason: 'Counted again' }));
    expect(res).toMatchObject({ status: 'saved', result: { closeNumber: 4, flags: { closedTwice: true } } });
    const day = (await report(shop.manager)).body;
    expect(day.closes.map((c) => [c.closeNumber, c.inEffect])).toEqual([[4, true], [3, false], [2, false], [1, false]]);
    expect(day.toCheck.filter((c) => c.type === 'dayClose' && c.flags.includes('closedTwice'))).toHaveLength(2);
  });
});

describe('what a close refuses', () => {
  test.each([
    ['a sales associate', 'associate', {}, 'FORBIDDEN'],
    ['a day in the future', 'manager', { businessDate: '2026-12-02', recordedAt: at(18) }, 'VALIDATION_FAILED'],
    ['8 days back', 'manager', { businessDate: '2026-11-23' }, 'VALIDATION_FAILED'],
    ['a reason when the count matches', 'manager', { lines: [{ method: 'cash', expectedMinor: 100, countedMinor: 100, differenceReason: 'unknown' }] }, 'VALIDATION_FAILED'],
    ['"other" without a note', 'manager', { lines: [{ method: 'cash', expectedMinor: 100, countedMinor: 90, differenceReason: 'other' }] }, 'VALIDATION_FAILED'],
    ['an unknown payment method', 'manager', { lines: [{ method: 'gold', expectedMinor: 0, countedMinor: 0 }] }, 'PAYMENT_METHOD_UNKNOWN'],
    ['the same method twice', 'manager', { lines: [{ method: 'cash', expectedMinor: 0, countedMinor: 0 }, { method: 'cash', expectedMinor: 0, countedMinor: 0 }] }, 'VALIDATION_FAILED'],
    ['change to start with but no cash counted', 'manager', { startingCashMinor: 500, lines: [{ method: 'mobile_money', expectedMinor: 0, countedMinor: 0 }] }, 'VALIDATION_FAILED'],
    ['closing again without a reason', 'manager', { replacesDayCloseId: '00000000-0000-4000-8000-000000000000' }, 'VALIDATION_FAILED'],
    ['a close to replace that does not exist', 'manager', { replacesDayCloseId: '00000000-0000-4000-8000-000000000000', replaceReason: 'Again' }, 'NOT_FOUND'],
    ['a counted amount below zero', 'manager', { lines: [{ method: 'cash', expectedMinor: 0, countedMinor: -1, differenceReason: 'unknown' }] }, 'INVALID_PAYLOAD'],
  ])('refused: %s', async (_label, role, fields, code) => {
    expect(await one(shop[role], closeOp(fields))).toMatchObject({ status: 'rejected', error: { code } });
  });

  test('a close to replace from another day is refused', async () => {
    const earlier = await one(shop.manager, closeOp({ businessDate: '2026-11-28' }));
    expect(earlier.status).toBe('saved');
    expect(await one(shop.manager, closeOp({ replacesDayCloseId: earlier.result.dayCloseId, replaceReason: 'Again' })))
      .toMatchObject({ status: 'rejected', error: { code: 'VALIDATION_FAILED', fields: { replacesDayCloseId: expect.any(String) } } });
  });

  test("'other' with a note is accepted; the same close pushed twice is applied once", async () => {
    const operation = closeOp({ businessDate: '2026-11-29', lines: [{ method: 'cash', expectedMinor: 100, countedMinor: 90, differenceReason: 'other', differenceNote: 'Porter took change' }] });
    expect((await one(shop.manager, operation)).status).toBe('saved');
    expect((await one(shop.manager, operation)).status).toBe('duplicate');
    expect(await s().DayClose.count({ where: { businessDate: '2026-11-29' } })).toBe(1);
  });
});

describe('refunds to check in the report', () => {
  test('a correction flagged refundCheck is listed with how much went back beyond the rules (owner and manager)', async () => {
    const day = '2026-11-27';
    const when = (h) => new Date(Date.UTC(2026, 10, 27, h)).toISOString();
    const paid = saleOp(shop.owner, { pairs: 1, recordedAt: when(9) });
    expect((await one(shop.owner, paid)).status).toBe('saved');
    const back = (recordedAt) => op('correction.create', {
      correctionId: randomUUID(), type: 'return', receiptNumber: receipt(shop.owner), locationId: shop.locationId, saleId: paid.payload.saleId, customerId: null,
      reason: 'wrong_size', note: null, items: [{ itemId: randomUUID(), saleItemId: paid.payload.items[0].itemId, quantityUnits: 1, priceMinor: 10000, condition: 'restock' }],
      valueInMinor: 10000, debtReducedMinor: 0, refundMinor: 10000, refundMethod: 'cash', keptAsCreditMinor: 0, noRefundMinor: 0, recordedAt,
    });
    expect((await one(shop.owner, back(when(10)))).status).toBe('saved');
    const second = back(when(11)); // the same item returned again (two phones offline): GH₵ 100.00 more back than was paid
    expect((await one(shop.owner, second)).result.flags).toMatchObject({ refundCheck: true, overReturn: true });
    for (const who of [shop.owner, shop.manager]) {
      const entry = (await report(who, day)).body.toCheck.find((c) => c.id === second.payload.correctionId);
      expect(entry).toMatchObject({ type: 'correction', saleId: paid.payload.saleId, refundMinor: 10000, refundMethod: 'cash', refundExcessMinor: 10000 });
      expect(entry.flags).toEqual(expect.arrayContaining(['refundCheck', 'overReturn']));
    }
  });
});

describe('pulls, past days and the checks', () => {
  test('owner and manager pull dayClose rows with their lines; an associate gets none', async () => {
    const rows = await pullRows(shop.manager, 'dayClose');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]).toEqual(expect.objectContaining({ businessDate: expect.any(String), closeNumber: expect.any(Number), lines: expect.any(Array) }));
    expect(rows[0].lines[0]).toEqual(expect.objectContaining({ method: expect.any(String), expectedMinor: expect.any(Number), countedMinor: expect.any(Number), differenceMinor: expect.any(Number) }));
    expect((await pullRows(shop.owner, 'dayClose')).length).toBe(rows.length);
    expect(await pullRows(shop.associate, 'dayClose')).toEqual([]);
  });

  test('a past day with nothing in it is all zeros; a future day and a bad date are refused', async () => {
    const empty = (await report(shop.owner, '2026-01-15')).body;
    expect(empty).toMatchObject({ date: '2026-01-15', today: false, salesCount: 0, salesMinor: 0, closes: [], arrivedAfterClose: null, priceChanges: [], toCheck: [] });
    expect((await report(shop.owner, '2026-12-02')).body.error).toMatchObject({ code: 'VALIDATION_FAILED', fields: { date: expect.any(String) } });
    expect((await report(shop.owner, '2026-02-30')).body.error.code).toBe('VALIDATION_FAILED');
  });

  test('a day close is a permanent record: the code cannot change it', async () => {
    const close = await s().DayClose.findOne({ where: {} });
    expect(() => s().DayClose.update({ notes: 'changed' }, { where: { id: close.id } })).toThrow(/permanent/);
    expect(() => s().DayCloseLine.update({ countedMinor: 1 }, { where: { dayCloseId: close.id } })).toThrow(/permanent/);
  });

  test('the read-only checks agree', async () => {
    for (const check of [checkSequences, checkOperations, checkBalances, checkReceipts]) expect(await check(db.getSequelize())).toEqual([]);
  });
});
