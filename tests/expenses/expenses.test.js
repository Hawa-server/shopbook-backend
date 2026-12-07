// BE11: expenses and their categories (Epic 6b) through real pushes and
// pulls on the test database. Covers: who may add and edit categories
// (everyone adds, owner and manager edit; same names are a warning),
// recording expenses (every role; the rules on amount, method, category and
// description; a switched-off method flagged; a hidden category accepted),
// the "spent on" day (AC9), reversals (owner and manager, in full, once,
// never of a reversal; the original unchanged), what each role pulls
// (associates only their own, no reversals), and the read-only checks.

const { randomUUID } = require('node:crypto');
const db = require('../../src/db');
const { scoped } = require('../../src/services/scoped');
const { checkSequences, checkOperations } = require('../../src/checks/syncChecks');
const { resetDatabase, dbApp, createClock, signUpOwner, signInAgent, signupBody } = require('../helpers/dbApp');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const biz = (businessId) => ({ ...XHR, 'X-Business': businessId });
const T0 = Date.UTC(2026, 10, 30, 9, 0, 0); // 30 Nov 2026, 09:00 (Accra)
const at = (minutes = 0) => new Date(T0 + minutes * 60000).toISOString();
const DAY = 24 * 60;

let ctx;
let shop;
beforeAll(async () => {
  await resetDatabase();
  ctx = dbApp({ clock: createClock(T0) });
  const { agent, res } = await signUpOwner(ctx.app, ctx.config);
  const businessId = res.body.businesses[0].id;
  const device = await agent.registerIn(businessId);
  const owner = { phone: agent, businessId, deviceId: device.deviceId, userId: res.body.user.id };
  const locationId = (await db.getModels().Location.findOne({ where: { businessId } })).id;
  shop = { owner, manager: await staff(owner, 'manager'), associate: await staff(owner, 'associate'), associateB: await staff(owner, 'associate'), businessId, locationId };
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
  return { phone: agent, businessId: o.businessId, deviceId: device.deviceId, userId: res.body.user.id };
}

function push(who, ops) { return who.phone.post('/api/sync/push').set(biz(who.businessId)).send({ deviceId: who.deviceId, operations: ops }); }
function op(type, payload) { return { opId: randomUUID(), type, recordedOnline: false, payload }; }
const one = async (who, operation) => (await push(who, [operation])).body.results[0];
const s = () => scoped({ business: { id: shop.businessId } }, db.getModels());
const pullRows = async (who, type) => (await who.phone.get('/api/sync/pull?since=0&limit=500').set(biz(who.businessId))).body.rows.filter((r) => r.type === type).map((r) => r.data);

const newCategory = (name, categoryId = randomUUID()) => op('expenseCategory.upsert', { categoryId, baseVersion: null, fields: { name } });
const expense = (fields = {}) => op('expense.create', {
  expenseId: randomUUID(), locationId: shop.locationId, description: 'Porters', amountMinor: 2000, method: 'cash', recordedAt: at(), ...fields,
});
const reverse = (expenseId, fields = {}) => op('expense.create', {
  expenseId: randomUUID(), locationId: shop.locationId, correctsExpenseId: expenseId, correctionReason: 'Typed 200 instead of 20', recordedAt: at(30), ...fields,
});

describe('categories', () => {
  test('anyone adds a category (the app creates one the first time it is used); only the owner or a manager edits it', async () => {
    const categoryId = randomUUID();
    expect(await one(shop.associate, newCategory('Porters', categoryId))).toMatchObject({ status: 'saved', result: { version: 1 } });
    expect(await one(shop.associate, op('expenseCategory.upsert', { categoryId, baseVersion: 1, fields: { name: 'Carriers' } })))
      .toMatchObject({ status: 'rejected', error: { code: 'FORBIDDEN' } });
    expect(await one(shop.manager, op('expenseCategory.upsert', { categoryId, baseVersion: 1, fields: { name: 'Carriers' } }))).toMatchObject({ status: 'saved', result: { version: 2 } });
    expect(await one(shop.owner, op('expenseCategory.upsert', { categoryId, baseVersion: 2, fields: { isActive: false } }))).toMatchObject({ status: 'saved', result: { version: 3 } });
    expect(await s().ChangeLog.count({ where: { entity: 'expenseCategory', entityId: categoryId } })).toBe(3);
  });

  test('two phones creating the same name: both saved, the second warned (never an error)', async () => {
    const first = randomUUID();
    await one(shop.owner, newCategory('Market levy', first));
    const second = await one(shop.associate, newCategory(' market  LEVY ', randomUUID()));
    expect(second).toMatchObject({ status: 'saved', result: { warnings: [{ code: 'EXPENSE_CATEGORY_DUPLICATE', categoryId: first }] } });
  });

  test('editing a category that does not exist is NOT_FOUND', async () => {
    expect((await one(shop.owner, op('expenseCategory.upsert', { categoryId: randomUUID(), baseVersion: 1, fields: { name: 'X' } }))).error.code).toBe('NOT_FOUND');
  });
});

describe('recording expenses', () => {
  test('every role records one; the first money record locks the business currency', async () => {
    for (const who of [shop.owner, shop.manager, shop.associate]) {
      const res = await one(who, expense());
      expect(res).toMatchObject({ status: 'saved', result: { businessDate: '2026-11-30' } });
    }
    expect((await db.getModels().Business.findByPk(shop.businessId)).moneyRecordedAt).not.toBeNull();
  });

  test('with a category and no description; a hidden category is still accepted', async () => {
    const categoryId = randomUUID();
    await one(shop.owner, newCategory('Transport', categoryId));
    await one(shop.owner, op('expenseCategory.upsert', { categoryId, baseVersion: 1, fields: { isActive: false } }));
    expect((await one(shop.associate, expense({ categoryId, description: null }))).status).toBe('saved');
  });

  test.each([
    ['no category and no description', { description: null }, 'VALIDATION_FAILED'],
    ['no amount', { amountMinor: undefined }, 'VALIDATION_FAILED'],
    ['an amount of 0', { amountMinor: 0 }, 'INVALID_PAYLOAD'],
    ['more than GH₵ 1,000,000.00', { amountMinor: 100000001 }, 'VALIDATION_FAILED'],
    ['an unknown method', { method: 'gold' }, 'PAYMENT_METHOD_UNKNOWN'],
    ['an unknown category', { categoryId: randomUUID() }, 'NOT_FOUND'],
    ['a reason on a new expense', { correctionReason: 'why' }, 'VALIDATION_FAILED'],
  ])('refused: %s', async (_label, fields, code) => {
    const operation = expense(fields);
    if (fields.amountMinor === undefined && 'amountMinor' in fields) delete operation.payload.amountMinor;
    expect(await one(shop.owner, operation)).toMatchObject({ status: 'rejected', error: { code } });
  });

  test('a switched-off payment method is saved and flagged methodDisabled (owner and manager see the flag)', async () => {
    const settings = await s().BusinessSettings.findOne({ where: {} });
    await one(shop.owner, op('settings.update', { baseVersion: settings.version, changes: { paymentMethods: ['cash'] } }));
    const res = await one(shop.manager, expense({ method: 'mobile_money' }));
    expect(res).toMatchObject({ status: 'saved', result: { flags: { methodDisabled: true } } });
    const assoc = await one(shop.associate, expense({ method: 'mobile_money' }));
    expect(assoc.result.flags).not.toHaveProperty('methodDisabled');
    const now = await s().BusinessSettings.findOne({ where: {} });
    await one(shop.owner, op('settings.update', { baseVersion: now.version, changes: { paymentMethods: ['cash', 'mobile_money'] } }));
  });

  test('the same expense pushed twice is saved once', async () => {
    const operation = expense();
    const [a, b] = (await push(shop.owner, [operation, operation])).body.results;
    expect([a.status, b.status]).toEqual(['saved', 'duplicate']);
  });
});

describe('the "spent on" day (AC9)', () => {
  test('today or up to 7 days back sets the business day', async () => {
    expect((await one(shop.owner, expense({ spentOn: '2026-11-30' }))).result.businessDate).toBe('2026-11-30');
    expect((await one(shop.owner, expense({ spentOn: '2026-11-23' }))).result.businessDate).toBe('2026-11-23');
  });

  test('more than 7 days back, or in the future, is refused', async () => {
    expect((await one(shop.owner, expense({ spentOn: '2026-11-22' }))).error).toMatchObject({ code: 'VALIDATION_FAILED', fields: { spentOn: expect.any(String) } });
    expect((await one(shop.owner, expense({ spentOn: '2026-12-01' }))).error.code).toBe('VALIDATION_FAILED');
  });

  test('recorded offline days ago and synced now: the 7 days count from when the phone recorded it', async () => {
    const res = await one(shop.owner, expense({ recordedAt: at(-5 * DAY), spentOn: '2026-11-18' })); // recorded 25 Nov, spent 18 Nov
    expect(res).toMatchObject({ status: 'saved', result: { businessDate: '2026-11-18' } });
  });
});

describe('reversals', () => {
  test('owner or manager reverses in full; the reversal copies the original and counts on its own day; the original is unchanged', async () => {
    const original = expense({ amountMinor: 20000, spentOn: '2026-11-28' });
    await one(shop.associate, original);
    const before = await s().Expense.findOne({ where: { id: original.payload.expenseId }, raw: true });
    const rev = reverse(original.payload.expenseId);
    expect(await one(shop.manager, rev)).toMatchObject({ status: 'saved', result: { businessDate: '2026-11-30' } });
    const row = await s().Expense.findOne({ where: { id: rev.payload.expenseId }, raw: true });
    expect([Number(row.amountMinor), row.method, row.description, row.correctsExpenseId]).toEqual([20000, 'cash', 'Porters', original.payload.expenseId]);
    expect(await s().Expense.findOne({ where: { id: original.payload.expenseId }, raw: true })).toEqual(before);
  });

  test('once only; never of a reversal; an associate can\'t; a reversal names nothing but the original and a reason', async () => {
    const original = expense();
    await one(shop.owner, original);
    const first = reverse(original.payload.expenseId);
    await one(shop.owner, first);
    expect((await one(shop.manager, reverse(original.payload.expenseId))).error.code).toBe('ALREADY_REVERSED');
    expect((await one(shop.owner, reverse(first.payload.expenseId))).error.code).toBe('CANNOT_REVERSE_A_REVERSAL');
    const other = expense();
    await one(shop.associate, other);
    expect((await one(shop.associate, reverse(other.payload.expenseId))).error.code).toBe('FORBIDDEN');
    expect((await one(shop.owner, reverse(other.payload.expenseId, { amountMinor: 100 }))).error.code).toBe('VALIDATION_FAILED');
    expect((await one(shop.owner, reverse(randomUUID()))).error.code).toBe('NOT_FOUND');
  });
});

describe('what each role pulls', () => {
  test('owner and manager: every expense with reversals; an associate: only their own, never a reversal; categories for everyone', async () => {
    const mine = expense({ description: 'Mine' });
    await one(shop.associate, mine);
    const theirs = expense({ description: 'Theirs' });
    await one(shop.associateB, theirs);
    const rev = reverse(mine.payload.expenseId);
    await one(shop.owner, rev);

    const managerIds = (await pullRows(shop.manager, 'expense')).map((e) => e.id);
    expect(managerIds).toEqual(expect.arrayContaining([mine.payload.expenseId, theirs.payload.expenseId, rev.payload.expenseId]));
    const assoc = await pullRows(shop.associate, 'expense');
    expect(assoc.map((e) => e.id)).toContain(mine.payload.expenseId);
    expect(assoc.map((e) => e.id)).not.toContain(theirs.payload.expenseId);
    expect(assoc.some((e) => e.correctsExpenseId)).toBe(false);
    expect((await pullRows(shop.associate, 'expenseCategory')).length).toBeGreaterThan(0);
  });

  test('an expense row carries everything the day\'s figures (BE12) need', async () => {
    const row = (await pullRows(shop.owner, 'expense'))[0];
    expect(Object.keys(row).sort()).toEqual(['amountMinor', 'businessDate', 'categoryId', 'correctionReason', 'correctsExpenseId', 'description', 'flags', 'id', 'locationId', 'method', 'receivedAt', 'recordedAt', 'recordedBy', 'spentOn'].sort());
  });
});

describe('afterwards', () => {
  test('check:sequences and check:operations find nothing wrong', async () => {
    expect(await checkSequences(db.getSequelize())).toEqual([]);
    expect(await checkOperations(db.getSequelize())).toEqual([]);
  });
});
