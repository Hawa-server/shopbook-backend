// BE10 Part B: exchanges (correction.create, type exchange) through real
// pushes on the test database. Covers: size 40 for 41 at the same price
// (both stock lines move), dearer goods paid now or on credit (a new debt
// lot), cheaper goods settled like a return (debt on the sale first), items
// going out priced like a sale (version, wholesale, a changed price needs a
// note), the flags for items going out (below zero, below cost for the
// owner only), damaged items coming back, what each role pulls, and the
// read-only checks.

const { randomUUID } = require('node:crypto');
const db = require('../../src/db');
const { scoped } = require('../../src/services/scoped');
const { checkReceipts, checkBalances } = require('../../src/checks/moneyChecks');
const { checkStock } = require('../../src/checks/stockChecks');
const { checkSequences, checkOperations } = require('../../src/checks/syncChecks');
const { resetDatabase, dbApp, createClock, signUpOwner, signInAgent, signupBody } = require('../helpers/dbApp');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const biz = (businessId) => ({ ...XHR, 'X-Business': businessId });
const T0 = Date.UTC(2026, 10, 23, 9, 0, 0);
const at = (minutes = 0) => new Date(T0 + minutes * 60000).toISOString();

let ctx;
let shop;
beforeAll(async () => {
  await resetDatabase();
  ctx = dbApp({ clock: createClock(T0) });
  shop = await setUp();
}, 180000);
afterAll(() => db.closeDatabase());

// An owner and a manager; a shoe with sizes 40 and 41 (GH₵ 100.00 retail,
// GH₵ 80.00 wholesale, cost 60.00), a dearer bag (GH₵ 150.00) and a cheaper
// belt (GH₵ 60.00, cost 50.00), each with stock; and a last-pair cap with none.
async function setUp() {
  const { agent, res } = await signUpOwner(ctx.app, ctx.config);
  const businessId = res.body.businesses[0].id;
  const device = await agent.registerIn(businessId);
  const owner = { phone: agent, businessId, deviceId: device.deviceId, code: device.deviceCode, next: 1 };
  const locationId = (await db.getModels().Location.findOne({ where: { businessId } })).id;
  const shoe = randomUUID();
  const size40 = randomUUID();
  const size41 = randomUUID();
  const bag = randomUUID();
  const belt = randomUUID();
  const cap = randomUUID();
  const opening = (productId, sizeId, quantityUnits) => op('stock.create', { movementId: randomUUID(), type: 'opening', locationId, productId, sizeId, quantityUnits, recordedAt: at(-60) });
  const ops = [
    op('product.upsert', { productId: shoe, baseVersion: null, fields: { name: 'Exchange shoe', type: 'shoes', unit: 'pair', retailMinor: 10000, wholesaleMinor: 8000, costMinor: 6000 } }),
    op('size.upsert', { sizeId: size40, productId: shoe, baseVersion: null, fields: { label: '40', sortOrder: 0 } }),
    op('size.upsert', { sizeId: size41, productId: shoe, baseVersion: null, fields: { label: '41', sortOrder: 1 } }),
    op('product.upsert', { productId: bag, baseVersion: null, fields: { name: 'Exchange bag', type: 'other', unit: 'piece', retailMinor: 15000, costMinor: 9000 } }),
    op('product.upsert', { productId: belt, baseVersion: null, fields: { name: 'Exchange belt', type: 'other', unit: 'piece', retailMinor: 6000, costMinor: 5000 } }),
    op('product.upsert', { productId: cap, baseVersion: null, fields: { name: 'Exchange cap', type: 'other', unit: 'piece', retailMinor: 10000, costMinor: 4000 } }),
    opening(shoe, size40, 50), opening(shoe, size41, 50), opening(bag, null, 50), opening(belt, null, 50),
  ];
  const results = (await push(owner, ops)).body.results;
  expect(results.every((r) => r.status === 'saved')).toBe(true);
  return { owner, manager: await staff(owner, 'manager'), businessId, locationId, shoe, size40, size41, bag, belt, cap };
}

async function staff(o, role) {
  const phoneNumber = signupBody().phone;
  const added = await o.phone.post('/api/team').set(biz(o.businessId)).send({ name: `A ${role}`, phone: phoneNumber, role });
  const { agent } = await signInAgent(ctx.app, ctx.config, phoneNumber, added.body.temporaryPassword);
  await agent.post('/api/auth/change-password').set(XHR).send({ currentPassword: added.body.temporaryPassword, newPassword: `${role}-pass-2026` });
  agent.setPassword(`${role}-pass-2026`);
  await agent.post('/api/auth/accept-terms').set(XHR).send({ version: '1' });
  const device = await agent.registerIn(o.businessId);
  return { phone: agent, businessId: o.businessId, deviceId: device.deviceId, code: device.deviceCode, next: 1 };
}

function push(who, ops) { return who.phone.post('/api/sync/push').set(biz(who.businessId)).send({ deviceId: who.deviceId, operations: ops }); }
function op(type, payload) { return { opId: randomUUID(), type, recordedOnline: false, payload }; }
const one = async (who, operation) => (await push(who, [operation])).body.results[0];
const s = () => scoped({ business: { id: shop.businessId } }, db.getModels());
const receipt = (who) => `${who.code}-${String(who.next++).padStart(4, '0')}`;
const balanceOf = async (id) => Number((await s().Customer.findOne({ where: { id } })).balanceMinor);

async function customer() {
  const customerId = randomUUID();
  await one(shop.owner, op('customer.upsert', { customerId, baseVersion: null, fields: { name: `Exchange customer ${customerId.slice(0, 5)}` } }));
  return customerId;
}

// A sale of one shoe, size 40 (retail GH₵ 100.00 or wholesale GH₵ 80.00), with `cash` paid and the rest on credit.
async function shoeSale({ customerId = null, cash = 10000, priceType = 'retail', recordedAt = at(-30) } = {}) {
  const price = priceType === 'retail' ? 10000 : 8000;
  const saleId = randomUUID();
  const itemId = randomUUID();
  const res = await one(shop.owner, op('sale.create', {
    saleId, receiptNumber: receipt(shop.owner), locationId: shop.locationId, customerId, priceType,
    items: [{ itemId, productId: shop.shoe, sizeId: shop.size40, quantityUnits: 1, productVersion: 1, sizeVersion: 1, setPriceMinor: price, agreedPriceMinor: price, lineTotalMinor: price }],
    payments: cash > 0 ? [{ paymentId: randomUUID(), method: 'cash', amountMinor: Math.min(cash, price) }] : [],
    subtotalMinor: price, paidMinor: Math.min(cash, price), creditMinor: price - Math.min(cash, price), recordedAt,
  }));
  expect(res.status).toBe('saved');
  return { saleId, itemId, price };
}

// An item going out: `which` is [productId, sizeId, setPrice]; the agreed price defaults to the set price.
const goingOut = ([productId, sizeId, setPrice], { agreed = setPrice, note = null, qty = 1 } = {}) => ({
  itemId: randomUUID(), productId, sizeId, quantityUnits: qty, productVersion: 1, ...(sizeId ? { sizeVersion: 1 } : {}),
  setPriceMinor: setPrice, agreedPriceMinor: agreed, lineTotalMinor: agreed * qty, ...(note ? { priceNote: note } : {}),
});

// An exchange of the sale's shoe for `out` items. `settle`: the split of
// what's left over either way.
function exchangeOp(who, theSale, out, { customerId = null, valueIn = theSale.price, refund = 0, method = 'cash', kept = 0, noRefund = 0, note = null, extraPaid = 0, paidMethod = 'cash', extraCredit = 0, condition = 'restock', extra = {} } = {}) {
  const valueOut = out.reduce((n, i) => n + i.lineTotalMinor, 0);
  const back = Math.max(valueIn - valueOut, 0);
  return op('correction.create', {
    correctionId: randomUUID(), type: 'exchange', receiptNumber: receipt(who), locationId: shop.locationId, saleId: theSale.saleId, customerId,
    reason: 'wrong_size', note,
    items: [{ itemId: randomUUID(), saleItemId: theSale.itemId, quantityUnits: 1, priceMinor: valueIn, condition, ...(condition === 'damaged' ? { removalId: randomUUID() } : {}) }],
    outItems: out, valueInMinor: valueIn, valueOutMinor: valueOut,
    debtReducedMinor: back - refund - kept - noRefund, refundMinor: refund, refundMethod: refund > 0 ? method : null, keptAsCreditMinor: kept, noRefundMinor: noRefund,
    extraPaidMinor: extraPaid, extraPaidMethod: extraPaid > 0 ? paidMethod : null, extraCreditMinor: extraCredit,
    recordedAt: at(5), ...extra,
  });
}
const SIZE41 = () => [shop.shoe, shop.size41, 10000];
const BAG = () => [shop.bag, null, 15000];
const BELT = () => [shop.belt, null, 6000];

describe('even swaps', () => {
  test('size 40 for 41 at the same price: both stock lines move, nothing to settle', async () => {
    const theSale = await shoeSale();
    const operation = exchangeOp(shop.owner, theSale, [goingOut(SIZE41())]);
    const res = await one(shop.owner, operation);
    expect(res).toMatchObject({ status: 'saved', result: { valueInMinor: 10000, valueOutMinor: 10000, debtReducedMinor: 0, extraPaidMinor: 0, extraCreditMinor: 0 } });
    const moves = await s().StockMovement.findAll({ where: { correctionId: operation.payload.correctionId }, raw: true });
    expect(moves.map((m) => [m.type, m.sizeId, m.quantityUnits]).sort()).toEqual([['exchange_in', shop.size40, 1], ['exchange_out', shop.size41, -1]].sort());
  });
});

describe('dearer goods: the customer pays the difference', () => {
  test('paid now in cash', async () => {
    const theSale = await shoeSale();
    const res = await one(shop.owner, exchangeOp(shop.owner, theSale, [goingOut(BAG())], { extraPaid: 5000 }));
    expect(res).toMatchObject({ status: 'saved', result: { valueOutMinor: 15000, extraPaidMinor: 5000, extraCreditMinor: 0 } });
  });

  test('on credit: a new debt lot (exchange_credit) for the customer', async () => {
    const c = await customer();
    const theSale = await shoeSale({ customerId: c });
    const operation = exchangeOp(shop.owner, theSale, [goingOut(BAG())], { customerId: c, extraCredit: 5000 });
    expect((await one(shop.owner, operation)).status).toBe('saved');
    expect(await balanceOf(c)).toBe(5000);
    const lots = await s().DebtLot.findAll({ where: { customerId: c }, raw: true });
    expect(lots.map((l) => [l.sourceType, l.sourceId, Number(l.outstandingMinor)])).toEqual([['exchange_credit', operation.payload.correctionId, 5000]]);
  });

  test('on credit needs a customer; paid now and on credit must add up to the difference', async () => {
    const theSale = await shoeSale();
    expect((await one(shop.owner, exchangeOp(shop.owner, theSale, [goingOut(BAG())], { extraCredit: 5000 }))).error.code).toBe('VALIDATION_FAILED');
    expect((await one(shop.owner, exchangeOp(shop.owner, theSale, [goingOut(BAG())], { extraPaid: 4000 }))).error.code).toBe('CORRECTION_TOTALS_MISMATCH');
  });
});

describe('cheaper goods: settled like a return', () => {
  test('money back for the difference', async () => {
    const theSale = await shoeSale();
    const res = await one(shop.owner, exchangeOp(shop.owner, theSale, [goingOut(BELT())], { refund: 4000 }));
    expect(res).toMatchObject({ status: 'saved', result: { valueOutMinor: 6000, debtReducedMinor: 0, flags: { refundCheck: false } } });
  });

  test("on a credit sale the difference comes off that sale's debt first", async () => {
    const c = await customer();
    const theSale = await shoeSale({ customerId: c, cash: 0 }); // GH₵ 100.00 owed
    const res = await one(shop.owner, exchangeOp(shop.owner, theSale, [goingOut(BELT())], { customerId: c }));
    expect(res.result.debtReducedMinor).toBe(4000);
    expect(await balanceOf(c)).toBe(6000);
  });

  test('cash back while the sale still had debt is saved and flagged refundCheck', async () => {
    const c = await customer();
    const theSale = await shoeSale({ customerId: c, cash: 0 });
    const res = await one(shop.owner, exchangeOp(shop.owner, theSale, [goingOut(BELT())], { customerId: c, refund: 4000 }));
    expect(res).toMatchObject({ status: 'saved', result: { flags: { refundCheck: true } } });
    expect(await balanceOf(c)).toBe(10000); // the debt stays owed
  });
});

describe('items going out are priced like a sale', () => {
  test('a wholesale sale exchanges at wholesale prices', async () => {
    const theSale = await shoeSale({ priceType: 'wholesale', cash: 8000 });
    expect((await one(shop.owner, exchangeOp(shop.owner, theSale, [goingOut([shop.shoe, shop.size41, 8000])]))).status).toBe('saved');
    expect(await one(shop.owner, exchangeOp(shop.owner, theSale, [goingOut([shop.shoe, shop.size41, 10000])])))
      .toMatchObject({ status: 'rejected', error: { code: 'PRICE_VERSION_MISMATCH', fields: { 'outItems.0.setPriceMinor': expect.any(String) } } });
  });

  test('a changed price needs a note; a line total that is wrong is a mismatch; an unknown product is NOT_FOUND', async () => {
    const theSale = await shoeSale();
    expect((await one(shop.owner, exchangeOp(shop.owner, theSale, [goingOut(SIZE41(), { agreed: 9000 })], { refund: 1000 }))).error)
      .toMatchObject({ code: 'VALIDATION_FAILED', fields: { 'outItems.0.priceNote': expect.any(String) } });
    expect((await one(shop.owner, exchangeOp(shop.owner, theSale, [goingOut(SIZE41(), { agreed: 9000, note: 'Regular customer' })], { refund: 1000 }))).status).toBe('saved');
    const wrong = goingOut(SIZE41());
    wrong.lineTotalMinor = 9999;
    expect((await one(shop.owner, exchangeOp(shop.owner, theSale, [wrong], { extraPaid: 0, refund: 1 }))).error.code).toBe('CORRECTION_TOTALS_MISMATCH');
    expect((await one(shop.owner, exchangeOp(shop.owner, theSale, [goingOut([randomUUID(), null, 10000])]))).error.code).toBe('NOT_FOUND');
  });
});

describe('flags for items going out', () => {
  test('out of stock: saved and flagged belowZeroOnArrival (on the correction and its movement)', async () => {
    const theSale = await shoeSale();
    const operation = exchangeOp(shop.owner, theSale, [goingOut([shop.cap, null, 10000])]);
    const res = await one(shop.owner, operation);
    expect(res).toMatchObject({ status: 'saved', result: { flags: { belowZeroOnArrival: true } } });
    const out = await s().StockMovement.findOne({ where: { correctionId: operation.payload.correctionId, type: 'exchange_out' }, raw: true });
    expect(out.flags.belowZeroOnArrival).toBe(true);
  });

  test("below cost: the owner sees belowCost, a manager's result never has it", async () => {
    const theSale = await shoeSale();
    const res = await one(shop.manager, exchangeOp(shop.manager, theSale, [goingOut(BELT(), { agreed: 4000, note: 'Clearance' })], { refund: 6000 }));
    expect(res.status).toBe('saved');
    expect(res.result.flags).not.toHaveProperty('belowCost');
    const row = await s().Correction.findOne({ where: { id: res.result.correctionId } });
    expect(row.flags.belowCost).toBe(true);
  });

  test('a damaged item coming back: exchange_in, then a damaged removal', async () => {
    const theSale = await shoeSale();
    const operation = exchangeOp(shop.owner, theSale, [goingOut(SIZE41())], { condition: 'damaged' });
    expect((await one(shop.owner, operation)).status).toBe('saved');
    const moves = await s().StockMovement.findAll({ where: { correctionId: operation.payload.correctionId }, raw: true });
    expect(moves.map((m) => [m.type, m.quantityUnits, m.reason]).sort()).toEqual([['exchange_in', 1, null], ['exchange_out', -1, null], ['removal', -1, 'damaged']].sort());
  });
});

// Returning goods that went OUT in an exchange (owner's decision, 25 Nov
// 2026): the return names the exchange's going-out item.
describe('returning goods received in an exchange', () => {
  // A return of `qty` of an exchange's going-out item.
  const returnExchanged = (who, theSale, exchangeItemId, { customerId = null, price = 15000, refund = 0, debt = 0, kept = 0, noRefund = 0, note = null, itemExtra = {}, recordedAt = at(10) } = {}) => op('correction.create', {
    correctionId: randomUUID(), type: 'return', receiptNumber: receipt(who), locationId: shop.locationId, saleId: theSale.saleId, customerId,
    reason: 'changed_mind', note,
    items: [{ itemId: randomUUID(), exchangeItemId, quantityUnits: 1, priceMinor: price, condition: 'restock', ...itemExtra }],
    valueInMinor: price, debtReducedMinor: debt, refundMinor: refund, refundMethod: refund > 0 ? 'cash' : null, keptAsCreditMinor: kept, noRefundMinor: noRefund, recordedAt,
  });
  // The server plan's worked example: shoes GH₵ 100.00 paid in cash, swapped
  // for a GH₵ 150.00 bag (GH₵ 30.00 more in cash, GH₵ 20.00 on credit).
  async function bagExchange() {
    const c = await customer();
    const theSale = await shoeSale(); // paid in full, no customer
    const exchange = exchangeOp(shop.owner, theSale, [goingOut(BAG())], { customerId: c, extraPaid: 3000, extraCredit: 2000 });
    expect((await one(shop.owner, exchange)).status).toBe('saved');
    expect(await balanceOf(c)).toBe(2000);
    return { c, theSale, bagItemId: exchange.payload.outItems[0].itemId, exchangeId: exchange.payload.correctionId };
  }

  test('worked example: the bag comes back; GH₵ 20.00 off the exchange\'s credit first, GH₵ 130.00 back in cash, no refundCheck', async () => {
    const { c, theSale, bagItemId, exchangeId } = await bagExchange();
    const res = await one(shop.owner, returnExchanged(shop.owner, theSale, bagItemId, { customerId: c, debt: 2000, refund: 13000 }));
    expect(res).toMatchObject({ status: 'saved', result: { valueInMinor: 15000, debtReducedMinor: 2000, flags: { refundCheck: false, overReturn: false } } });
    expect(await balanceOf(c)).toBe(0);
    const lot = await s().DebtLot.findOne({ where: { customerId: c, sourceType: 'exchange_credit', sourceId: exchangeId }, raw: true });
    expect(Number(lot.outstandingMinor)).toBe(0); // the return took off the exchange's own debt
    expect(await s().CreditLot.count({ where: { customerId: c } })).toBe(0);
    const back = await s().StockMovement.findOne({ where: { correctionId: res.result.correctionId }, raw: true });
    expect([back.type, back.productId, back.quantityUnits]).toEqual(['return_in', shop.bag, 1]);
  });

  test('all GH₵ 150.00 back in cash while GH₵ 20.00 was still owed: saved, flagged refundCheck, the debt stays', async () => {
    const { c, theSale, bagItemId } = await bagExchange();
    const res = await one(shop.owner, returnExchanged(shop.owner, theSale, bagItemId, { customerId: c, refund: 15000 }));
    expect(res).toMatchObject({ status: 'saved', result: { flags: { refundCheck: true } } });
    expect(await balanceOf(c)).toBe(2000);
  });

  test('capped by what went out: the bag returned twice is saved and flagged overReturn', async () => {
    const { c, theSale, bagItemId } = await bagExchange();
    await one(shop.owner, returnExchanged(shop.owner, theSale, bagItemId, { customerId: c, debt: 2000, refund: 13000 }));
    const again = await one(shop.manager, returnExchanged(shop.manager, theSale, bagItemId, { customerId: c, noRefund: 15000, note: 'Second phone' }));
    expect(again).toMatchObject({ status: 'saved', result: { flags: { overReturn: true } } });
  });

  test('valued at the price it went out at: never higher, lower only with a note', async () => {
    const { c, theSale, bagItemId } = await bagExchange();
    expect((await one(shop.owner, returnExchanged(shop.owner, theSale, bagItemId, { customerId: c, price: 15001, refund: 13001, debt: 2000 }))).error)
      .toMatchObject({ code: 'VALIDATION_FAILED', fields: { 'items.0.priceMinor': expect.any(String) } });
    expect((await one(shop.owner, returnExchanged(shop.owner, theSale, bagItemId, { customerId: c, price: 12000, refund: 10000, debt: 2000 }))).error)
      .toMatchObject({ code: 'VALIDATION_FAILED', fields: { 'items.0.priceNote': expect.any(String) } });
  });

  test('the return period counts from the exchange, not the sale', async () => {
    const theSale = await shoeSale({ recordedAt: at(-10 * 24 * 60) }); // sold 10 days ago (period 7)
    const exchange = exchangeOp(shop.owner, theSale, [goingOut(SIZE41())], { extra: { recordedAt: at(-2 * 24 * 60) } }); // exchanged 2 days ago
    expect((await one(shop.owner, exchange)).result.flags.afterReturnPeriod).toBe(true); // the exchange itself was late
    const res = await one(shop.owner, returnExchanged(shop.owner, theSale, exchange.payload.outItems[0].itemId, { price: 10000, refund: 10000 }));
    expect(res).toMatchObject({ status: 'saved', result: { flags: { afterReturnPeriod: false } } });
  });

  test("another sale's exchange item is NOT_FOUND; naming both a sale line and an exchange item is refused", async () => {
    const { theSale, bagItemId } = await bagExchange();
    const other = await shoeSale();
    expect((await one(shop.owner, returnExchanged(shop.owner, other, bagItemId, { refund: 15000 }))).error.code).toBe('NOT_FOUND');
    expect((await one(shop.owner, returnExchanged(shop.owner, theSale, bagItemId, { refund: 15000, itemExtra: { saleItemId: theSale.itemId } }))).error.code).toBe('INVALID_PAYLOAD');
  });
});

describe('what each role pulls', () => {
  test('the owner sees the cost of items going out; a manager never does', async () => {
    const rowsOf = async (who) => (await who.phone.get('/api/sync/pull?since=0&limit=500').set(biz(who.businessId))).body.rows.filter((r) => r.type === 'correction' && r.data.type === 'exchange');
    const ownerOut = (await rowsOf(shop.owner)).flatMap((r) => r.data.items.filter((i) => i.direction === 'out'));
    expect(ownerOut.length).toBeGreaterThan(0);
    expect(ownerOut.every((i) => 'unitCostMinor' in i)).toBe(true);
    const managerItems = (await rowsOf(shop.manager)).flatMap((r) => r.data.items);
    expect(managerItems.some((i) => 'unitCostMinor' in i)).toBe(false);
    expect((await rowsOf(shop.manager)).some((r) => 'belowCost' in r.data.flags)).toBe(false);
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
