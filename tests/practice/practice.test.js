// BE16: the practice shop (Epic 0 AC40) on the test database. Covers: any
// member opens it (made once, even when two people open it together), the
// samples (customers without phone numbers, a 10-day-old debt), practice
// records never reaching the real shop, the team following the real one,
// resets (new number, 409 PRACTICE_RESET for old phones, real shop untouched),
// no emails, and closing and purging a business that has a practice shop.

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('../../src/db');
const { purgeClosed, localToday } = require('../../scripts/support/purge-closed');
const { deleteBusinessData, DeleteRefused } = require('../../src/services/deleteBusinessData');
const { runOperation } = require('../../src/sync/runOperation');
const { operations } = require('../../src/sync/operations');
const { checkSequences, checkOperations } = require('../../src/checks/syncChecks');
const { checkBalances, checkReceipts } = require('../../src/checks/moneyChecks');
const { checkStock } = require('../../src/checks/stockChecks');
const { resetDatabase, dbApp, createClock, signUpOwner, signInAgent, signupBody } = require('../helpers/dbApp');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const biz = (businessId) => ({ ...XHR, 'X-Business': businessId });
const T0 = Date.UTC(2026, 11, 4, 9, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;
const PHOTO = fs.readFileSync(path.join(__dirname, '../fixtures/photos/canvas.webp'));

let ctx;
let real;
let owner;
let manager;
let associate;
let practice; // { businessId, practiceNumber }
beforeAll(async () => {
  await resetDatabase();
  ctx = dbApp({ clock: createClock(T0) });
  const body = signupBody({ businessName: 'Real Shop' });
  const { agent, res } = await signUpOwner(ctx.app, ctx.config, body);
  real = res.body.businesses[0].id;
  await agent.registerIn(real);
  owner = { phone: agent, userId: res.body.user.id, password: body.password };
  manager = await staff('manager');
  associate = await staff('associate');
}, 180000);
afterAll(() => db.closeDatabase());

// A staff member with their own phone, registered in the real shop.
async function staff(role) {
  const phoneNumber = signupBody().phone;
  const added = await owner.phone.post('/api/team').set(biz(real)).send({ name: `A ${role}`, phone: phoneNumber, role });
  const { agent, res } = await signInAgent(ctx.app, ctx.config, phoneNumber, added.body.temporaryPassword);
  await agent.post('/api/auth/change-password').set(XHR).send({ currentPassword: added.body.temporaryPassword, newPassword: `${role}-pass-2026` });
  agent.setPassword(`${role}-pass-2026`);
  await agent.post('/api/auth/accept-terms').set(XHR).send({ version: '1' });
  await agent.registerIn(real);
  return { phone: agent, userId: res.body.user.id, membershipId: added.body.member.membershipId };
}

const models = () => db.getModels();
const op = (type, payload) => ({ opId: randomUUID(), type, recordedOnline: false, payload });
const open = (who) => who.phone.post('/api/practice/open').set(biz(real));
const reset = (who) => who.phone.post('/api/practice/reset').set(biz(real));
const me = async (who) => (await who.phone.get('/api/auth/me').set(XHR)).body.businesses;
const pull = (who, number) => who.phone.get(`/api/sync/pull?since=0&limit=500${number === undefined ? '' : `&practiceNumber=${number}`}`).set(biz(practice.businessId));
const push = (who, number, ops) => who.phone.post('/api/sync/push').set(biz(practice.businessId)).send({ deviceId: who.practiceDevice.deviceId, practiceNumber: number, operations: ops });
const rowsOf = async (who, type) => (await pull(who, practice.practiceNumber)).body.rows.filter((r) => r.type === type).map((r) => r.data);

// A cash sale of one sample T-shirt, as the phone would send it.
async function practiceSale(who) {
  const shirt = (await rowsOf(who, 'product')).find((p) => p.name === 'Plain T-shirt');
  const size = (await rowsOf(who, 'size')).find((z) => z.productId === shirt.id);
  const [location] = await rowsOf(who, 'location');
  who.next = (who.next ?? 0) + 1;
  return op('sale.create', {
    saleId: randomUUID(), receiptNumber: `${who.practiceDevice.deviceCode}-${String(who.next).padStart(4, '0')}`, locationId: location.id, customerId: null, priceType: 'retail',
    items: [{ itemId: randomUUID(), productId: shirt.id, sizeId: size.id, quantityUnits: 1, productVersion: 1, sizeVersion: 1, setPriceMinor: 5000, agreedPriceMinor: 5000, lineTotalMinor: 5000 }],
    payments: [{ paymentId: randomUUID(), method: 'cash', amountMinor: 5000 }], subtotalMinor: 5000, paidMinor: 5000, creditMinor: 0, recordedAt: new Date(T0).toISOString(),
  });
}

describe('opening it', () => {
  test('two people open it together: one practice shop, everyone in it with their own role', async () => {
    expect((await reset(owner)).body.error.code).toBe('NOT_FOUND'); // never opened yet
    const results = await Promise.all([open(associate), open(manager)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    practice = results[0].body.practice;
    expect(results[1].body.practice).toEqual(practice);
    expect(practice.practiceNumber).toBe(1);
    expect(await models().Business.count({ where: { practiceForBusinessId: real } })).toBe(1);
    for (const [who, role] of [[owner, 'owner'], [manager, 'manager'], [associate, 'associate']]) {
      const list = await me(who);
      expect(list.map((b) => [b.id, b.role, b.isPractice, b.practiceNumber])).toEqual([[real, role, false, null], [practice.businessId, role, true, 1]]);
    }
  });

  test('every member registers and syncs it on its own; no email is sent about it', async () => {
    const before = ctx.outbox.length;
    for (const who of [owner, manager, associate]) {
      who.practiceDevice = await who.phone.registerIn(practice.businessId);
      expect((await pull(who, 1)).status).toBe(200);
    }
    expect(ctx.outbox.length).toBe(before);
  });

  test('the samples: sizes, half yards, customers without a phone number, a debt due in Remind today', async () => {
    expect((await rowsOf(owner, 'product')).map((p) => p.name).sort()).toEqual(['Black sandal', 'Gold kente', 'Plain T-shirt', 'White sneaker']);
    expect((await rowsOf(owner, 'stockMovement')).map((m) => m.quantityUnits)).toContain(40); // 20 yards
    const customers = await rowsOf(owner, 'customer');
    expect(customers).toHaveLength(3);
    expect(customers.map((c) => c.phone)).toEqual([null, null, null]);
    const due = (await owner.phone.get('/api/reports/reminders').set(biz(practice.businessId))).body.customers;
    expect(due).toEqual([expect.objectContaining({ balanceMinor: 15000, daysOwed: 10, phone: null })]);
    for (const row of await rowsOf(associate, 'product')) expect(row).not.toHaveProperty('costMinor');
  });

  test('a practice sale never reaches the real shop', async () => {
    expect((await push(associate, 1, [await practiceSale(associate)])).body.results[0].status).toBe('saved');
    expect(await models().Sale.count({ where: { businessId: real } })).toBe(0);
    expect((await owner.phone.get('/api/reports/day').set(biz(real))).body.salesCount).toBe(0);
    expect((await owner.phone.get('/api/export/customers.csv').set(biz(real))).text).not.toContain('Practice customer');
    expect((await owner.phone.get('/api/reports/day').set(biz(practice.businessId))).body.salesCount).toBe(1);
  });
});

describe('the team follows the real shop', () => {
  const copy = (userId) => models().Membership.findOne({ where: { businessId: practice.businessId, userId } });

  test('a new member, a new role and an accepted invitation are copied; a removed member loses both', async () => {
    const extra = await staff('associate');
    expect(await copy(extra.userId)).toMatchObject({ role: 'associate', isActive: true });
    await owner.phone.patch(`/api/team/${extra.membershipId}`).set(biz(real)).send({ role: 'manager' });
    expect((await copy(extra.userId)).role).toBe('manager');
    extra.practiceDevice = await extra.phone.registerIn(practice.businessId);
    await owner.phone.delete(`/api/team/${extra.membershipId}`).set(biz(real));
    expect((await pull(extra, 1)).body.error.code).toBe('ACCESS_REMOVED');
    expect((await models().Device.findByPk(extra.practiceDevice.deviceId)).isActive).toBe(false);

    const other = await signUpOwner(ctx.app, ctx.config, signupBody({ businessName: 'Other Shop' }));
    await owner.phone.post('/api/team').set(biz(real)).send({ name: 'Invited', phone: other.res.body.user.phone, role: 'associate' });
    expect(await copy(other.res.body.user.id)).toBeNull(); // not in the team until they accept
    const [invitation] = (await other.agent.get('/api/auth/me').set(XHR)).body.invitations;
    await other.agent.post(`/api/auth/invitations/${invitation.membershipId}/accept`).set(XHR);
    expect(await copy(other.res.body.user.id)).toMatchObject({ role: 'associate', isActive: true });
  });

  test("the practice shop itself can't change the team, be closed, or open another one", async () => {
    const at = biz(practice.businessId);
    const tries = [
      owner.phone.post('/api/team').set(at).send({ name: 'X', phone: signupBody().phone, role: 'manager' }),
      owner.phone.post('/api/business/close').set(at).send({ currentPassword: owner.password, confirmName: 'Real Shop' }),
      owner.phone.post('/api/practice/open').set(at), owner.phone.post('/api/practice/reset').set(at),
    ];
    for (const t of tries) expect((await t).body.error.code).toBe('FORBIDDEN');
  });
});

describe('resetting it', () => {
  test('only the owner; the samples come back with a new number; the real shop and the phones stay', async () => {
    for (const who of [manager, associate]) expect((await reset(who)).body.error.code).toBe('FORBIDDEN');
    const photoId = randomUUID();
    expect((await owner.phone.put(`/api/photos/${photoId}`).set({ ...biz(practice.businessId), 'Content-Type': 'image/webp' }).send(PHOTO)).status).toBe(200);
    const realRows = async () => [await models().Membership.count({ where: { businessId: real } }), await models().Device.count({ where: { businessId: real } })];
    const before = await realRows();
    const stale = await practiceSale(associate); // made offline, before the reset

    const res = await reset(owner);
    expect(res.body.practice).toEqual({ businessId: practice.businessId, practiceNumber: 2 });
    expect(await realRows()).toEqual(before);
    expect(await models().Sale.count({ where: { businessId: practice.businessId } })).toBe(0);
    expect([...ctx.deps.photoStorage.objects.keys()].filter((k) => k.startsWith(practice.businessId))).toEqual([]);
    expect((await models().ChangeLog.findOne({ where: { businessId: real, entity: 'practice' } })).after).toEqual({ event: 'reset', practiceNumber: 2 });

    // The phone that was offline: refused, nothing of it saved.
    expect((await push(associate, 1, [stale])).body.error.code).toBe('PRACTICE_RESET');
    expect((await pull(associate, 1)).body.error.code).toBe('PRACTICE_RESET');
    expect((await pull(associate)).body.error).toMatchObject({ code: 'VALIDATION_FAILED', fields: { practiceNumber: expect.any(String) } });
    expect(await models().Sale.count({ where: { businessId: practice.businessId } })).toBe(0);

    // It clears its practice data, takes the new number and carries on with the same device.
    practice = res.body.practice;
    expect((await me(associate))[1].practiceNumber).toBe(2);
    expect(await rowsOf(associate, 'product')).toHaveLength(4);
    expect((await push(associate, 2, [await practiceSale(associate)])).body.results[0].status).toBe('saved');
  });

  test('a push already under way when the reset lands is refused too', async () => {
    const business = await models().Business.findByPk(practice.businessId);
    const stale = { ...business.get({ plain: true }), practiceNumber: practice.practiceNumber - 1 }; // read before the reset
    const context = {
      business: stale, user: await models().User.findByPk(owner.userId), device: await models().Device.findByPk(owner.practiceDevice.deviceId),
      membership: await models().Membership.findOne({ where: { businessId: practice.businessId, userId: owner.userId } }),
    };
    const payload = { customerId: randomUUID(), baseVersion: null, fields: { name: 'Too late' } };
    await expect(runOperation(ctx.deps, { context, opId: randomUUID(), type: 'customer.upsert', payload, definition: operations['customer.upsert'] }))
      .rejects.toMatchObject({ status: 409, code: 'PRACTICE_RESET' });
    expect(await models().Customer.count({ where: { name: 'Too late' } })).toBe(0);
  });

  test('syncs racing a reset: each is saved before it and wiped, or refused; never left behind', async () => {
    for (let i = 0; i < 5; i += 1) {
      const number = practice.practiceNumber;
      const add = () => op('customer.upsert', { customerId: randomUUID(), baseVersion: null, fields: { name: `Racing ${i}` } });
      const [done, ...pushes] = await Promise.all([reset(owner), push(manager, number, [add()]), push(associate, number, [add()])]);
      expect(done.status).toBe(200);
      for (const p of pushes) expect(p.body.error?.code ?? p.body.results?.[0].status).toMatch(/^(PRACTICE_RESET|saved)$/);
      practice = done.body.practice;
      expect(await models().Customer.count({ where: { businessId: practice.businessId } })).toBe(3);
    }
  });

  test('a real business can never be reset', async () => {
    const deps = { models: models(), sequelize: db.getSequelize(), runTransaction: db.runTransaction, storage: ctx.deps.photoStorage };
    await expect(deleteBusinessData(deps, { businessId: real, reason: 'practice_reset', now: new Date(T0) })).rejects.toThrow(DeleteRefused);
  });

  test('the read-only checks agree', async () => {
    for (const check of [checkSequences, checkOperations, checkBalances, checkReceipts, checkStock]) expect(await check(db.getSequelize())).toEqual([]);
  });
});

test('someone added while the practice shop is being made is never missing from it (×8)', async () => {
  for (let i = 0; i < 8; i += 1) {
    const { agent, res } = await signUpOwner(ctx.app, ctx.config, signupBody({ businessName: `Race ${i}` }));
    const id = res.body.businesses[0].id;
    await agent.registerIn(id);
    const [added, opened] = await Promise.all([
      agent.post('/api/team').set(biz(id)).send({ name: 'Just added', phone: signupBody().phone, role: 'manager' }),
      agent.post('/api/practice/open').set(biz(id)),
    ]);
    expect([added.status, opened.status]).toEqual([201, 201]);
    expect(await models().Membership.count({ where: { businessId: opened.body.practice.businessId, isActive: true } })).toBe(2);
  }
});

test('closing the business closes its practice shop; cancelling brings both back; the purge deletes both', async () => {
  const close = () => owner.phone.post('/api/business/close').set(biz(real)).send({ currentPassword: owner.password, confirmName: 'Real Shop' });
  expect((await close()).status).toBe(200);
  expect((await pull(associate, practice.practiceNumber)).body.error.code).toBe('BUSINESS_CLOSING');
  expect((await owner.phone.delete('/api/business/close').set(biz(practice.businessId))).body.error.code).toBe('FORBIDDEN');
  expect((await owner.phone.delete('/api/business/close').set(biz(real))).status).toBe(200);
  expect((await pull(associate, practice.practiceNumber)).status).toBe(200);

  await close();
  const late = new Date(T0 + 31 * DAY_MS);
  const lines = [];
  const run = (argv) => purgeClosed({
    argv, models: models(), sequelize: db.getSequelize(), runTransaction: db.runTransaction, storage: ctx.deps.photoStorage, now: late, user: 'test-developer', print: (l) => lines.push(l),
  });
  await run(['--reason', 'Weekly check']);
  expect(lines.join('\n')).not.toContain(practice.businessId); // listed once, as its real business
  expect(await run(['--business', real, '--backup-taken', localToday(late), '--confirm-name', 'Real Shop', '--reason', 'Closed over 30 days ago'])).toBe(0);
  for (const id of [real, practice.businessId]) {
    expect(await models().Business.findByPk(id)).toBeNull();
    expect(await models().Membership.count({ where: { businessId: id } })).toBe(0);
  }
});
