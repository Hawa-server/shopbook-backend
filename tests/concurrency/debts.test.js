// test:concurrency (BE9, BE10, BE11, BE12): debt operations and returns that hit the SAME customer at the
// same moment from different phones (and, BE12, two closes of the same day), on a real MySQL database (never mocks).
// Each case runs 20 times; `npm run test:concurrency` runs the whole file
// three times in a row. After every case the read-only checks must agree.

const { randomUUID } = require('node:crypto');
const db = require('../../src/db');
const { checkBalances, checkReceipts } = require('../../src/checks/moneyChecks');
const { checkSequences } = require('../../src/checks/syncChecks');
const { resetDatabase, dbApp, signUpOwner, signInAgent, signupBody } = require('../helpers/dbApp');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const biz = (businessId) => ({ ...XHR, 'X-Business': businessId });
const REPEATS = 20;

let ctx;
let owner;
let manager;
let locationId;
let productId;
beforeAll(async () => {
  await resetDatabase();
  ctx = dbApp();
  const { agent, res } = await signUpOwner(ctx.app, ctx.config);
  const businessId = res.body.businesses[0].id;
  const device = await agent.registerIn(businessId);
  owner = { phone: agent, businessId, deviceId: device.deviceId, code: device.deviceCode, next: 1 };
  const phoneNumber = signupBody().phone;
  const added = await agent.post('/api/team').set(biz(businessId)).send({ name: 'Manager', phone: phoneNumber, role: 'manager' });
  const signedIn = await signInAgent(ctx.app, ctx.config, phoneNumber, added.body.temporaryPassword);
  await signedIn.agent.post('/api/auth/change-password').set(XHR).send({ currentPassword: added.body.temporaryPassword, newPassword: 'manager-pass-2026' });
  signedIn.agent.setPassword('manager-pass-2026');
  await signedIn.agent.post('/api/auth/accept-terms').set(XHR).send({ version: '1' });
  const md = await signedIn.agent.registerIn(businessId);
  manager = { phone: signedIn.agent, businessId, deviceId: md.deviceId, code: md.deviceCode, next: 1 };
  locationId = (await db.getModels().Location.findOne({ where: { businessId } })).id;
  productId = randomUUID();
  await push(owner, [op('product.upsert', { productId, baseVersion: null, fields: { name: 'Race sandal', type: 'other', unit: 'pair', retailMinor: 10000, costMinor: 5000 } })]);
}, 180000);
afterAll(() => db.closeDatabase());

function op(type, payload) { return { opId: randomUUID(), type, recordedOnline: false, payload }; }
function push(who, ops) { return who.phone.post('/api/sync/push').set(biz(who.businessId)).send({ deviceId: who.deviceId, operations: ops }); }
const one = async (who, operation) => (await push(who, [operation])).body.results[0];
const receipt = (who) => `${who.code}-${String(who.next++).padStart(5, '0')}`;
const now = () => new Date().toISOString();

// A new customer owing `pairs` × GH₵ 100.00 from one credit sale.
async function owingCustomer(pairs) {
  const customerId = randomUUID();
  await one(owner, op('customer.upsert', { customerId, baseVersion: null, fields: { name: 'Race customer' } }));
  await one(owner, creditSale(owner, customerId, pairs));
  return customerId;
}
function creditSale(who, customerId, pairs) {
  return op('sale.create', {
    saleId: randomUUID(), receiptNumber: receipt(who), locationId, customerId, priceType: 'retail',
    items: [{ itemId: randomUUID(), productId, sizeId: null, quantityUnits: pairs, productVersion: 1, setPriceMinor: 10000, agreedPriceMinor: 10000, lineTotalMinor: pairs * 10000 }],
    payments: [], subtotalMinor: pairs * 10000, paidMinor: 0, creditMinor: pairs * 10000, recordedAt: now(),
  });
}
const repay = (who, customerId, amountMinor) => op('repayment.create', { repaymentId: randomUUID(), receiptNumber: receipt(who), customerId, amountMinor, method: 'cash', recordedAt: now() });
const balanceOf = async (customerId) => Number((await db.getModels().Customer.findByPk(customerId)).balanceMinor);
// The checks that must agree after every race.
async function checksAgree() {
  const sequelize = db.getSequelize();
  expect(await checkBalances(sequelize)).toEqual([]);
  expect(await checkReceipts(sequelize)).toEqual([]);
  expect(await checkSequences(sequelize)).toEqual([]);
}

test(`two repayments for the same customer from two phones at the same moment: both saved, both counted (×${REPEATS})`, async () => {
  for (let i = 0; i < REPEATS; i += 1) {
    const c = await owingCustomer(1);
    const results = await Promise.all([one(owner, repay(owner, c, 7000)), one(manager, repay(manager, c, 7000))]);
    expect(results.map((r) => r.status)).toEqual(['saved', 'saved']);
    expect(await balanceOf(c)).toBe(-4000); // overpaid together: in credit, never refused
    expect(results.filter((r) => r.result.flags.overpaid).length).toBe(1); // the one that arrived second
  }
  await checksAgree();
});

test(`a repayment and a credit sale for the same customer at the same moment (×${REPEATS})`, async () => {
  for (let i = 0; i < REPEATS; i += 1) {
    const c = await owingCustomer(1);
    const results = await Promise.all([one(owner, repay(owner, c, 5000)), one(manager, creditSale(manager, c, 2))]);
    expect(results.map((r) => r.status)).toEqual(['saved', 'saved']);
    expect(await balanceOf(c)).toBe(25000);
  }
  await checksAgree();
});

test(`two reversals of the same repayment at the same moment: one saved, one ALREADY_REVERSED (×${REPEATS})`, async () => {
  for (let i = 0; i < REPEATS; i += 1) {
    const c = await owingCustomer(2);
    const original = await one(owner, repay(owner, c, 5000));
    const reverse = (who) => op('repayment.create', { repaymentId: randomUUID(), receiptNumber: receipt(who), customerId: c, correctsRepaymentId: original.result.repaymentId, correctionReason: 'Wrong amount', recordedAt: now() });
    const results = await Promise.all([one(owner, reverse(owner)), one(manager, reverse(manager))]);
    expect(results.map((r) => r.status === 'saved' ? 'saved' : r.error.code).sort()).toEqual(['ALREADY_REVERSED', 'saved']);
    expect(await balanceOf(c)).toBe(20000);
  }
  await checksAgree();
});

// ---- BE10: returns racing other records on the same sale ------------------

// A credit sale to a new customer, returning its sale and line IDs.
async function owingSale(pairs) {
  const customerId = randomUUID();
  await one(owner, op('customer.upsert', { customerId, baseVersion: null, fields: { name: 'Race return customer' } }));
  const sale = creditSale(owner, customerId, pairs);
  await one(owner, sale);
  return { customerId, saleId: sale.payload.saleId, itemId: sale.payload.items[0].itemId };
}
// A return of `pairs` (GH₵ 100.00 each) taken entirely off the debt.
const returnOp = (who, { customerId, saleId, itemId }, pairs = 1) => op('correction.create', {
  correctionId: randomUUID(), type: 'return', receiptNumber: receipt(who), locationId, saleId, customerId, reason: 'wrong_size',
  items: [{ itemId: randomUUID(), saleItemId: itemId, quantityUnits: pairs, priceMinor: 10000, condition: 'restock' }],
  valueInMinor: pairs * 10000, debtReducedMinor: pairs * 10000, refundMinor: 0, refundMethod: null, keptAsCreditMinor: 0, noRefundMinor: 0, recordedAt: now(),
});

test(`two returns of the same sale line from two phones at the same moment: both saved, exactly one overReturn (×${REPEATS})`, async () => {
  const { checkStock } = require('../../src/checks/stockChecks');
  for (let i = 0; i < REPEATS; i += 1) {
    const theSale = await owingSale(1);
    const results = await Promise.all([one(owner, returnOp(owner, theSale)), one(manager, returnOp(manager, theSale))]);
    expect(results.map((r) => r.status)).toEqual(['saved', 'saved']);
    expect(results.filter((r) => r.result.flags.overReturn)).toHaveLength(1);
    // The first takes the GH₵ 100.00 debt; the second finds none left: credit (the known gap, flagged).
    expect(await balanceOf(theSale.customerId)).toBe(-10000);
  }
  await checksAgree();
  expect(await checkStock(db.getSequelize())).toEqual([]);
});

test(`a return and a repayment on the same sale's debt at the same moment: both saved, the balance is the same either way (×${REPEATS})`, async () => {
  for (let i = 0; i < REPEATS; i += 1) {
    const theSale = await owingSale(2); // GH₵ 200.00 on credit
    const results = await Promise.all([one(owner, returnOp(owner, theSale)), one(manager, repay(manager, theSale.customerId, 10000))]);
    expect(results.map((r) => r.status)).toEqual(['saved', 'saved']);
    expect(await balanceOf(theSale.customerId)).toBe(0);
  }
  await checksAgree();
});

// ---- BE11: two reversals of the same expense ----------------------------------

test(`two reversals of the same expense at the same moment: one saved, one ALREADY_REVERSED (×${REPEATS})`, async () => {
  for (let i = 0; i < REPEATS; i += 1) {
    const expenseId = randomUUID();
    await one(owner, op('expense.create', { expenseId, locationId, description: 'Porters', amountMinor: 2000, method: 'cash', recordedAt: now() }));
    const reverse = () => op('expense.create', { expenseId: randomUUID(), locationId, correctsExpenseId: expenseId, correctionReason: 'Wrong amount', recordedAt: now() });
    const results = await Promise.all([one(owner, reverse()), one(manager, reverse())]);
    expect(results.map((r) => (r.status === 'saved' ? 'saved' : r.error.code)).sort()).toEqual(['ALREADY_REVERSED', 'saved']);
    expect(await db.getModels().Expense.count({ where: { correctsExpenseId: expenseId } })).toBe(1);
  }
  await checksAgree();
});

// ---- BE12: two closes of the same day at the same moment ---------------------

test(`two phones close the same day at the same moment: both kept, numbered one after the other, the second flagged (×${REPEATS})`, async () => {
  const { dateIn } = require('../../src/lib/time');
  // The server's own clock (this file's app keeps a fixed test clock): its today, and records made then.
  const businessDate = dateIn('Africa/Accra', ctx.clock.now());
  const closedAt = new Date(ctx.clock.now()).toISOString();
  for (let i = 0; i < REPEATS; i += 1) {
    const latest = await db.getModels().DayClose.findOne({ where: { businessId: owner.businessId, businessDate }, order: [['closeNumber', 'DESC']] });
    const close = () => op('dayClose.create', {
      dayCloseId: randomUUID(), locationId, businessDate, startingCashMinor: null,
      lines: [{ method: 'cash', expectedMinor: 0, countedMinor: 0 }],
      replacesDayCloseId: latest ? latest.id : null, replaceReason: latest ? 'Counted again' : null, recordedAt: closedAt,
    });
    const results = await Promise.all([one(owner, close()), one(manager, close())]);
    expect(results.map((r) => r.status)).toEqual(['saved', 'saved']);
    const numbers = results.map((r) => r.result.closeNumber).sort((a, b) => a - b);
    const first = latest ? latest.closeNumber + 1 : 1;
    expect(numbers).toEqual([first, first + 1]);
    const second = results.find((r) => r.result.closeNumber === first + 1);
    expect(second.result.flags.closedTwice).toBe(true);
    expect(results.find((r) => r.result.closeNumber === first).result.flags.closedTwice).toBe(false);
  }
  await checksAgree();
});
