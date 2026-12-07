// BE15: closing a business (Epic 0 AC39, Decision F-23) and the purge
// support script, on the test database. Covers: who may close, the password
// and the typed name, staff losing access at once (and getting it back on
// cancel), the owner's email, what still works while closing (the download,
// cancel, GET /auth/me), and the purge: refused before the 30 days, without
// today's backup or the right name; after them, every row and photo file of
// the business is gone, another business is untouched, and a SupportAction
// records it.

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('../../src/db');
const { purgeClosed, localToday } = require('../../scripts/support/purge-closed');
const { resetDatabase, dbApp, createClock, signUpOwner, signInAgent, signupBody } = require('../helpers/dbApp');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const biz = (businessId) => ({ ...XHR, 'X-Business': businessId });
const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;
const at = (minutes = 0) => new Date(T0 + minutes * 60000).toISOString();
const PHOTO = fs.readFileSync(path.join(__dirname, '../fixtures/photos/canvas.webp'));

let ctx;
let clock;
let A;
let B;
beforeAll(async () => {
  await resetDatabase();
  clock = createClock(T0);
  ctx = dbApp({ clock });
  A = await shop('Closing Shop');
  B = await shop('Staying Shop');
}, 180000);
afterAll(() => db.closeDatabase());

// A business with an owner (password known), a manager and an associate.
async function shop(name) {
  const body = signupBody({ businessName: name });
  const { agent, res } = await signUpOwner(ctx.app, ctx.config, body);
  const businessId = res.body.businesses[0].id;
  const device = await agent.registerIn(businessId);
  const owner = { phone: agent, businessId, deviceId: device.deviceId, code: device.deviceCode, next: 1, userId: res.body.user.id, password: body.password, email: body.email };
  const locationId = (await db.getModels().Location.findOne({ where: { businessId } })).id;
  return { name, businessId, locationId, owner, manager: await staff(owner, 'manager'), associate: await staff(owner, 'associate') };
}

async function staff(o, role) {
  const phoneNumber = signupBody().phone;
  const added = await o.phone.post('/api/team').set(biz(o.businessId)).send({ name: `A ${role}`, phone: phoneNumber, role });
  const { agent, res } = await signInAgent(ctx.app, ctx.config, phoneNumber, added.body.temporaryPassword);
  await agent.post('/api/auth/change-password').set(XHR).send({ currentPassword: added.body.temporaryPassword, newPassword: `${role}-pass-2026` });
  agent.setPassword(`${role}-pass-2026`);
  await agent.post('/api/auth/accept-terms').set(XHR).send({ version: '1' });
  const device = await agent.registerIn(o.businessId);
  return { phone: agent, businessId: o.businessId, deviceId: device.deviceId, code: device.deviceCode, next: 1, userId: res.body.user.id };
}

function push(who, ops) { return who.phone.post('/api/sync/push').set(biz(who.businessId)).send({ deviceId: who.deviceId, operations: ops }); }
function op(type, payload) { return { opId: randomUUID(), type, recordedOnline: false, payload }; }
const one = async (who, operation) => (await push(who, [operation])).body.results[0];
const receipt = (who) => `${who.code}-${String(who.next++).padStart(4, '0')}`;
const pull = (who) => who.phone.get('/api/sync/pull?since=0&limit=10').set(biz(who.businessId));
const close = (who, fields) => who.phone.post('/api/business/close').set(biz(who.businessId)).send(fields);
const cancel = (who) => who.phone.delete('/api/business/close').set(biz(who.businessId));

// Records of every kind (with reversals and a chain of day closes, which
// point at their own tables), so the purge has real work to do.
async function fillWithRecords(s) {
  const o = s.owner;
  const productId = randomUUID();
  const sizeId = randomUUID();
  const photoId = randomUUID();
  expect((await o.phone.put(`/api/photos/${photoId}`).set({ ...biz(s.businessId), 'Content-Type': 'image/webp' }).send(PHOTO)).status).toBe(200);
  await push(o, [
    op('product.upsert', { productId, baseVersion: null, fields: { name: `Sandal ${s.name}`, type: 'shoes', unit: 'pair', retailMinor: 10000, costMinor: 6000, photoId } }),
    op('size.upsert', { sizeId, productId, baseVersion: null, fields: { label: '42', sortOrder: 0 } }),
    op('stock.create', { movementId: randomUUID(), type: 'opening', locationId: s.locationId, productId, sizeId, quantityUnits: 20, recordedAt: at(-60) }),
  ]);
  const customerId = randomUUID();
  await one(o, op('customer.upsert', { customerId, baseVersion: null, fields: { name: `Customer ${s.name}` } }));
  const saleId = randomUUID();
  const itemId = randomUUID();
  expect((await one(o, op('sale.create', {
    saleId, receiptNumber: receipt(o), locationId: s.locationId, customerId, priceType: 'retail',
    items: [{ itemId, productId, sizeId, quantityUnits: 2, productVersion: 1, sizeVersion: 1, setPriceMinor: 10000, agreedPriceMinor: 10000, lineTotalMinor: 20000 }],
    payments: [{ paymentId: randomUUID(), method: 'cash', amountMinor: 10000 }], subtotalMinor: 20000, paidMinor: 10000, creditMinor: 10000, recordedAt: at(),
  }))).status).toBe('saved');
  const repaymentId = randomUUID();
  await one(o, op('repayment.create', { repaymentId, receiptNumber: receipt(o), customerId, amountMinor: 5000, method: 'cash', recordedAt: at(1) }));
  await one(o, op('repayment.create', { repaymentId: randomUUID(), receiptNumber: receipt(o), customerId, correctsRepaymentId: repaymentId, correctionReason: 'Wrong', recordedAt: at(2) }));
  const expenseId = randomUUID();
  await one(o, op('expense.create', { expenseId, locationId: s.locationId, description: 'Porters', amountMinor: 500, method: 'cash', recordedAt: at(3) }));
  await one(o, op('expense.create', { expenseId: randomUUID(), locationId: s.locationId, correctsExpenseId: expenseId, correctionReason: 'Wrong', recordedAt: at(4) }));
  expect((await one(o, op('correction.create', {
    correctionId: randomUUID(), type: 'return', receiptNumber: receipt(o), locationId: s.locationId, saleId, customerId, reason: 'wrong_size', note: null,
    items: [{ itemId: randomUUID(), saleItemId: itemId, quantityUnits: 1, priceMinor: 10000, condition: 'restock' }],
    valueInMinor: 10000, debtReducedMinor: 10000, refundMinor: 0, refundMethod: null, keptAsCreditMinor: 0, noRefundMinor: 0, recordedAt: at(5),
  }))).status).toBe('saved');
  let replaces = null;
  for (let i = 0; i < 3; i += 1) {
    const dayCloseId = randomUUID();
    expect((await one(o, op('dayClose.create', {
      dayCloseId, locationId: s.locationId, businessDate: '2026-12-01', lines: [{ method: 'cash', expectedMinor: 0, countedMinor: 0 }],
      replacesDayCloseId: replaces, replaceReason: replaces ? 'Again' : null, recordedAt: at(10 + i),
    }))).status).toBe('saved');
    replaces = dayCloseId;
  }
  return { photoId };
}

// How many rows each business table has for a business (every table with a businessId column).
async function rowsOf(businessId) {
  const sequelize = db.getSequelize();
  const [tables] = await sequelize.query("SELECT TABLE_NAME AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'businessId' AND TABLE_NAME <> 'SupportAction'");
  const counts = {};
  for (const { t } of tables) {
    const [[row]] = await sequelize.query(`SELECT COUNT(*) AS n FROM \`${t}\` WHERE businessId = ?`, { replacements: [businessId] });
    if (Number(row.n) > 0) counts[t] = Number(row.n);
  }
  return counts;
}

describe('closing a business', () => {
  test('a manager or associate cannot close it', async () => {
    for (const who of [A.manager, A.associate]) {
      expect((await close(who, { currentPassword: 'x', confirmName: A.name })).body.error.code).toBe('FORBIDDEN');
    }
  });

  test('the wrong password is WRONG_PASSWORD; the wrong name is VALIDATION_FAILED; nothing changes', async () => {
    expect((await close(A.owner, { currentPassword: 'not-my-password', confirmName: A.name })).body.error).toMatchObject({ code: 'WRONG_PASSWORD', fields: { currentPassword: expect.any(String) } });
    expect((await close(A.owner, { currentPassword: A.owner.password, confirmName: 'Another Shop' })).body.error).toMatchObject({ code: 'VALIDATION_FAILED', fields: { confirmName: expect.stringContaining(A.name) } });
    expect((await db.getModels().Business.findByPk(A.businessId)).status).toBe('active');
  });

  test('closing: staff lose access at once, the owner is emailed, and only the download, cancel and /auth/me still work', async () => {
    await fillWithRecords(A);
    await fillWithRecords(B);
    const res = await close(A.owner, { currentPassword: A.owner.password, confirmName: `  ${A.name.toUpperCase()} ` });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'closing', closesOn: '2026-12-31', emailSent: true });
    const email = ctx.outbox.find((e) => e.template === 'business_closing');
    expect(email).toMatchObject({ to: A.owner.email, userId: A.owner.userId });
    expect(email.text).toContain('2026-12-31');

    for (const who of [A.manager, A.associate, A.owner]) expect((await pull(who)).body.error.code).toBe('BUSINESS_CLOSING');
    expect((await A.manager.phone.get('/api/reports/day').set(biz(A.businessId))).body.error.code).toBe('BUSINESS_CLOSING');
    expect((await A.manager.phone.get('/api/export/customers.csv').set(biz(A.businessId))).body.error.code).toBe('BUSINESS_CLOSING');
    expect((await A.owner.phone.get('/api/export/customers.csv').set(biz(A.businessId))).status).toBe(200);
    const me = (await A.owner.phone.get('/api/auth/me').set(XHR)).body;
    expect(me.businesses.find((x) => x.id === A.businessId)).toMatchObject({ status: 'closing', closesOn: '2026-12-31' });
    expect((await close(A.owner, { currentPassword: A.owner.password, confirmName: A.name })).body.error.code).toBe('BUSINESS_CLOSING');
    // Another business is untouched.
    expect((await pull(B.owner)).status).toBe(200);
  });

  test('cancelling within the 30 days gives everyone access back; cancelling an active business is NOT_CLOSING', async () => {
    expect((await cancel(A.manager)).body.error.code).toBe('BUSINESS_CLOSING');
    expect((await cancel(A.owner)).body).toEqual({ status: 'active', closesOn: null });
    expect((await pull(A.associate)).status).toBe(200);
    expect((await cancel(A.owner)).body.error.code).toBe('NOT_CLOSING');
    expect((await db.getModels().ChangeLog.count({ where: { businessId: A.businessId, entity: 'business' } }))).toBe(2);
  });
});

describe('the purge script', () => {
  const run = (argv, now) => {
    const lines = [];
    const models = db.getModels();
    return purgeClosed({
      argv, models, sequelize: db.getSequelize(), runTransaction: db.runTransaction, storage: ctx.deps.photoStorage,
      now, user: 'test-developer', print: (l) => lines.push(l),
    }).then((code) => ({ code, lines }));
  };
  const args = (now, fields = {}) => Object.entries({ '--business': A.businessId, '--backup-taken': localToday(now), '--confirm-name': A.name, '--reason': 'Closed by its owner over 30 days ago', ...fields }).flat();

  test('lists the closing businesses, read only', async () => {
    expect((await close(A.owner, { currentPassword: A.owner.password, confirmName: A.name })).status).toBe(200);
    expect(await run([], new Date(T0 + DAY_MS))).toMatchObject({ code: 1, lines: [expect.stringMatching(/--reason/)] });
    const { code, lines } = await run(['--reason', 'Weekly check'], new Date(T0 + DAY_MS));
    expect(code).toBe(0);
    expect(lines[0]).toContain(A.businessId);
    expect(lines[0]).toContain('not before');
  });

  test('refuses before the 30 days, without today\'s backup, or with the wrong name; nothing is deleted', async () => {
    const before = await rowsOf(A.businessId);
    const early = new Date(T0 + 29 * DAY_MS);
    expect(await run(args(early), early)).toMatchObject({ code: 1, lines: [expect.stringMatching(/can't be deleted before/)] });
    const late = new Date(T0 + 31 * DAY_MS);
    expect((await run(args(late, { '--backup-taken': '2026-01-01' }), late)).lines[0]).toMatch(/backup/);
    expect((await run(args(late, { '--confirm-name': 'Staying Shop' }), late)).lines[0]).toMatch(/confirm-name/);
    expect((await run(args(late, { '--business': B.businessId, '--confirm-name': B.name }), late)).lines[0]).toMatch(/not closing/);
    expect((await run(args(late, { '--reason': ' ' }), late)).lines[0]).toMatch(/--reason/);
    expect(await rowsOf(A.businessId)).toEqual(before);
    expect(await db.getModels().SupportAction.count()).toBe(0);
  });

  test('after 30 days: every row and photo file of the business is gone, another business untouched, a SupportAction written', async () => {
    const storage = ctx.deps.photoStorage;
    const bRows = await rowsOf(B.businessId);
    const bFiles = [...storage.objects.keys()].filter((k) => k.startsWith(`${B.businessId}/`)).length;
    expect([...storage.objects.keys()].some((k) => k.startsWith(`${A.businessId}/`))).toBe(true);
    expect((await rowsOf(A.businessId)).DayClose).toBe(3);

    const late = new Date(T0 + 31 * DAY_MS);
    const { code, lines } = await run(args(late, { '--reason': 'Test purge' }), late);
    expect(code).toBe(0);
    expect(lines[0]).toMatch(/Deleted "Closing Shop"/);

    expect(await rowsOf(A.businessId)).toEqual({});
    expect(await db.getModels().Business.findByPk(A.businessId)).toBeNull();
    expect([...storage.objects.keys()].filter((k) => k.startsWith(`${A.businessId}/`))).toEqual([]);
    expect(await rowsOf(B.businessId)).toEqual(bRows);
    expect([...storage.objects.keys()].filter((k) => k.startsWith(`${B.businessId}/`))).toHaveLength(bFiles);

    const log = await db.getModels().SupportAction.findOne({ where: { businessId: A.businessId } });
    expect(log).toMatchObject({ action: 'purge_closed', performedBy: 'test-developer', reason: 'Test purge' });
    expect(log.details.photos).toBe(1);
    expect(log.details.rows).toMatchObject({ Sale: 1, Repayment: 2, Expense: 2, DayClose: 3, Business: 1 });

    // The people keep their accounts; the business is simply gone from them.
    const me = (await A.owner.phone.get('/api/auth/me').set(XHR)).body;
    expect(me.businesses.map((x) => x.id)).not.toContain(A.businessId);
    // What phones see afterwards (api.md, "After a business is deleted"): 404
    // like an unknown business, for the owner and staff, on every business
    // endpoint; and it's gone from everyone's own list.
    for (const who of [A.owner, A.manager, A.associate]) {
      expect((await pull(who)).body.error.code).toBe('NOT_FOUND');
      expect((await push(who, [])).body.error.code).toBe('NOT_FOUND');
      expect((await who.phone.get('/api/export/customers.csv').set(biz(A.businessId))).body.error.code).toBe('NOT_FOUND');
      const mine = await who.phone.get('/api/auth/me').set(XHR);
      expect([mine.status, mine.body.businesses.map((x) => x.id)]).toEqual([200, []]);
    }
    expect((await pull(B.owner)).status).toBe(200);
  });

  test('a business that no longer exists is refused', async () => {
    const late = new Date(T0 + 40 * DAY_MS);
    expect((await run(args(late), late)).code).toBe(1);
  });
});
