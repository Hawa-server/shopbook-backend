// BE13: reminders (Epic 5), through real pushes, pulls and the check
// endpoint on the test database, with the app's test clock (it starts on
// 3 Nov 2026, 09:00 UTC, Accra time). Covers: who is due (7+ days, owing, not
// reminded in 7 days, not paused), the 40-day debt brought forward,
// reminder.record and the 7 days that follow, pausing (Epic 5 AC8), who may
// do what, the pull rows carrying everything the rule needs (and only to the
// owner and managers), and the endpoint agreeing with the rule worked out
// from a phone's pulled rows.

const { randomUUID } = require('node:crypto');
const db = require('../../src/db');
const { reminderStatus } = require('../../src/services/reminderRule');
const { resetDatabase, dbApp, signUpOwner, signInAgent, signupBody } = require('../helpers/dbApp');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const biz = (businessId) => ({ ...XHR, 'X-Business': businessId });
const DAY = 24 * 60 * 60 * 1000;

let ctx;
let shop;
let start;
beforeAll(async () => {
  await resetDatabase();
  ctx = dbApp();
  start = ctx.clock.now();
  shop = await team();
}, 120000);
afterAll(() => db.closeDatabase());

// An owner, a manager and an associate, each with a phone.
async function team() {
  const { agent, res } = await signUpOwner(ctx.app, ctx.config);
  const businessId = res.body.businesses[0].id;
  const device = await agent.registerIn(businessId);
  const owner = { phone: agent, businessId, deviceId: device.deviceId };
  const staff = async (role) => {
    const phoneNumber = signupBody().phone;
    const added = await owner.phone.post('/api/team').set(biz(businessId)).send({ name: `A ${role}`, phone: phoneNumber, role });
    const signed = await signInAgent(ctx.app, ctx.config, phoneNumber, added.body.temporaryPassword);
    await signed.agent.post('/api/auth/change-password').set(XHR).send({ currentPassword: added.body.temporaryPassword, newPassword: `${role}-pass-2026` });
    signed.agent.setPassword(`${role}-pass-2026`);
    await signed.agent.post('/api/auth/accept-terms').set(XHR).send({ version: '1' });
    const d = await signed.agent.registerIn(businessId);
    return { phone: signed.agent, businessId, deviceId: d.deviceId };
  };
  return { owner, manager: await staff('manager'), associate: await staff('associate'), businessId };
}

const op = (type, payload) => ({ opId: randomUUID(), type, recordedOnline: true, payload });
const push = (who, ops) => who.phone.post('/api/sync/push').set(biz(who.businessId)).send({ deviceId: who.deviceId, operations: ops });
const one = async (who, operation) => (await push(who, [operation])).body.results[0];
const now = () => new Date(ctx.clock.now()).toISOString();
const list = (who) => who.phone.get('/api/reports/reminders').set(biz(who.businessId));
const namesDue = async (who = shop.owner) => (await list(who)).body.customers.map((c) => c.name);

// A customer with a debt brought forward from `owedSince` (a business date).
async function owing(name, owedSince, { phone = signupBody().phone, amountMinor = 30000 } = {}) {
  const customerId = randomUUID();
  expect((await one(shop.owner, op('customer.upsert', { customerId, baseVersion: null, fields: { name, phone } }))).status).toBe('saved');
  if (owedSince) {
    expect((await one(shop.owner, op('openingDebt.create', { openingDebtId: randomUUID(), customerId, amountMinor, owedSince, recordedAt: now() }))).status).toBe('saved');
  }
  return customerId;
}
const writeOff = (customerId, amountMinor) => one(shop.owner, op('debtWriteOff.create', { writeOffId: randomUUID(), customerId, amountMinor, reason: 'disputed', recordedAt: now() }));
const remind = (who, customerId, channel = 'whatsapp') => one(who, op('reminder.record', { reminderId: randomUUID(), customerId, channel, recordedAt: now() }));

const ids = {};
describe('who is due today', () => {
  beforeAll(async () => {
    // Today is 2026-11-03 in Accra.
    ids.seven = await owing('Ama Seven Days', '2026-10-27');
    ids.six = await owing('Kofi Six Days', '2026-10-28');
    ids.forty = await owing('Esi Forty Days', '2026-09-24');
    ids.noPhone = await owing('Yaw No Phone', '2026-10-24', { phone: null });
    ids.paid = await owing('Abena Paid', '2026-09-01');
    await writeOff(ids.paid, 30000);
    ids.inCredit = await owing('Kwame In Credit', '2026-09-01');
    await writeOff(ids.inCredit, 40000); // 100.00 more than owed: in credit
    ids.paused = await owing('Akua Paused', '2026-09-01');
    expect((await one(shop.manager, op('customer.upsert', { customerId: ids.paused, baseVersion: 1, fields: { remindersPausedUntil: '2026-11-20' } }))).status).toBe('saved');
  }, 120000);

  test('7+ days owed, owing, not reminded, not paused: oldest debt first, with the fields the app needs', async () => {
    const res = await list(shop.owner);
    expect(res.status).toBe(200);
    expect(res.body.today).toBe('2026-11-03');
    expect(res.body.timezone).toBe('Africa/Accra');
    expect(res.body.customers.map((c) => [c.name, c.daysOwed])).toEqual([['Esi Forty Days', 40], ['Yaw No Phone', 10], ['Ama Seven Days', 7]]);
    const ama = res.body.customers.find((c) => c.name === 'Ama Seven Days');
    expect(Object.keys(ama).sort()).toEqual(['balanceMinor', 'customerId', 'daysOwed', 'language', 'lastRemindedAt', 'name', 'oldestUnpaidAt', 'phone'].sort());
    expect(ama).toMatchObject({ customerId: ids.seven, balanceMinor: 30000, lastRemindedAt: null, language: 'en' });
    expect(res.body.customers.find((c) => c.name === 'Yaw No Phone').phone).toBeNull();
    // Never: 6 days, paid in full, in credit, paused.
    for (const name of ['Kofi Six Days', 'Abena Paid', 'Kwame In Credit', 'Akua Paused']) expect(res.body.customers.map((c) => c.name)).not.toContain(name);
  });

  test('the manager gets the same list; an associate gets 403', async () => {
    expect(await namesDue(shop.manager)).toEqual(await namesDue(shop.owner));
    const res = await list(shop.associate);
    expect([res.status, res.body.error.code]).toEqual([403, 'FORBIDDEN']);
  });

  test("the endpoint agrees with the rule worked out from a manager's pulled rows (what the phone does offline)", async () => {
    const pulled = (await shop.manager.phone.get('/api/sync/pull?since=0').set(biz(shop.businessId))).body.rows;
    const reminders = pulled.filter((r) => r.type === 'reminder').map((r) => r.data);
    const fromPhone = pulled.filter((r) => r.type === 'customer').map((r) => r.data)
      .filter((c) => reminderStatus(c, reminders.filter((x) => x.customerId === c.id).map((x) => x.recordedAt), ctx.clock.now(), 'Africa/Accra').due)
      .map((c) => c.id).sort();
    expect(fromPhone).toEqual((await list(shop.manager)).body.customers.map((c) => c.customerId).sort());
  });
});

describe('recording a reminder', () => {
  test('after Send, the customer leaves the list for 7 days and comes back if they still owe', async () => {
    const res = await remind(shop.manager, ids.seven);
    expect(res).toMatchObject({ status: 'saved', result: { reminderId: expect.any(String), customerId: ids.seven, flags: { clockSkew: false } } });
    expect(await namesDue()).not.toContain('Ama Seven Days');

    ctx.clock.set(start + 6 * DAY); // 9 Nov: 6 days after the reminder
    expect(await namesDue()).not.toContain('Ama Seven Days');
    expect(await namesDue()).toContain('Kofi Six Days'); // now 12 days

    ctx.clock.set(start + 7 * DAY); // 10 Nov: 7 days after
    const back = (await list(shop.owner)).body.customers.find((c) => c.name === 'Ama Seven Days');
    expect(back).toMatchObject({ daysOwed: 14, lastRemindedAt: expect.stringMatching(/^2026-11-03T/) });
  });

  test("a reminder for a customer who isn't in this business, or an associate's, is refused; nothing is stored", async () => {
    const before = await db.getModels().CustomerReminder.count();
    expect(await remind(shop.manager, randomUUID())).toMatchObject({ status: 'rejected', error: { code: 'NOT_FOUND' } });
    expect(await remind(shop.associate, ids.six)).toMatchObject({ status: 'rejected', error: { code: 'FORBIDDEN' } });
    expect(await one(shop.owner, op('reminder.record', { reminderId: randomUUID(), customerId: ids.six, channel: 'email', recordedAt: now() })))
      .toMatchObject({ status: 'rejected', error: { code: 'INVALID_PAYLOAD' } });
    expect(await db.getModels().CustomerReminder.count()).toBe(before);
  });

  test('the same reminder pushed twice is saved once', async () => {
    const operation = op('reminder.record', { reminderId: randomUUID(), customerId: ids.six, channel: 'sms', recordedAt: now() });
    const [a, b] = (await push(shop.owner, [operation, operation])).body.results;
    expect([a.status, b.status]).toEqual(['saved', 'duplicate']);
    expect(await db.getModels().CustomerReminder.count({ where: { id: operation.payload.reminderId } })).toBe(1);
  });

  test('a reminder never changes what the customer owes', async () => {
    const c = await db.getModels().Customer.findByPk(ids.six);
    expect(Number(c.balanceMinor)).toBe(30000);
  });
});

describe('pausing reminders (Epic 5 AC8)', () => {
  test("paused until a date: not due before it, due again on it; null ends the pause early", async () => {
    ctx.clock.set(start + 16 * DAY); // 19 Nov
    expect(await namesDue()).not.toContain('Akua Paused');
    ctx.clock.set(start + 17 * DAY); // 20 Nov: the pause date
    expect(await namesDue()).toContain('Akua Paused');

    const v = (await db.getModels().Customer.findByPk(ids.paused)).version;
    await one(shop.owner, op('customer.upsert', { customerId: ids.paused, baseVersion: v, fields: { remindersPausedUntil: '2026-12-31' } }));
    expect(await namesDue()).not.toContain('Akua Paused');
    await one(shop.owner, op('customer.upsert', { customerId: ids.paused, baseVersion: v + 1, fields: { remindersPausedUntil: null } }));
    expect(await namesDue()).toContain('Akua Paused');
  });

  test("an associate can't pause reminders, also not when adding a customer; a bad date is refused", async () => {
    const v = (await db.getModels().Customer.findByPk(ids.paused)).version;
    expect(await one(shop.associate, op('customer.upsert', { customerId: ids.paused, baseVersion: v, fields: { remindersPausedUntil: '2026-12-31' } })))
      .toMatchObject({ status: 'rejected', error: { code: 'FORBIDDEN' } });
    expect(await one(shop.associate, op('customer.upsert', { customerId: randomUUID(), baseVersion: null, fields: { name: 'New', remindersPausedUntil: '2026-12-31' } })))
      .toMatchObject({ status: 'rejected', error: { code: 'FORBIDDEN' } });
    expect(await one(shop.owner, op('customer.upsert', { customerId: ids.paused, baseVersion: v, fields: { remindersPausedUntil: '20/12/2026' } })))
      .toMatchObject({ status: 'rejected', error: { code: 'INVALID_PAYLOAD' } });
  });
});

describe('pull rows (who sees what)', () => {
  const pullAll = async (who) => (await who.phone.get('/api/sync/pull?since=0').set(biz(who.businessId))).body.rows;

  test('the owner and managers get reminder rows and remindersPausedUntil; an associate gets neither', async () => {
    for (const who of [shop.owner, shop.manager]) {
      const rows = await pullAll(who);
      const reminder = rows.find((r) => r.type === 'reminder');
      expect(Object.keys(reminder.data).sort()).toEqual(['channel', 'customerId', 'flags', 'id', 'receivedAt', 'recordedAt', 'recordedBy']);
      expect(rows.filter((r) => r.type === 'customer').every((r) => 'remindersPausedUntil' in r.data)).toBe(true);
    }
    const rows = await pullAll(shop.associate);
    expect(rows.some((r) => r.type === 'reminder')).toBe(false);
    expect(rows.filter((r) => r.type === 'customer').some((r) => 'remindersPausedUntil' in r.data)).toBe(false);
  });
});
