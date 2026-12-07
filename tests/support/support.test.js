// BE17: the support scripts (scripts/support/), on the test database. Covers:
// every script refuses to run without --reason and then changes nothing;
// support:find shows a person's businesses and team (no customer data, no
// other members' numbers or emails, no practice shop) and records the look-up;
// support:counts leaves practice shops out; support:reset-owner-password
// needs the owner's own number, ends all her sign-ins, gives a temporary
// password she must replace, and is recorded; support:rebuild-balances
// refuses without today's backup, repairs a broken balance from the
// permanent records (and phones pull the corrected balance), and records
// each customer's before and after in SupportAction.

const { randomUUID } = require('node:crypto');
const db = require('../../src/db');
const { checkBalances } = require('../../src/checks/moneyChecks');
const { find } = require('../../scripts/support/find');
const { counts } = require('../../scripts/support/counts');
const { resetOwnerPassword } = require('../../scripts/support/reset-owner-password');
const { rebuildBalances } = require('../../scripts/support/rebuild-balances');
const { purgeClosed } = require('../../scripts/support/purge-closed');
const { localToday } = require('../../scripts/support/common');
const { resetDatabase, dbApp, createClock, signUpOwner, signInAgent, signupBody } = require('../helpers/dbApp');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const biz = (businessId) => ({ ...XHR, 'X-Business': businessId });
const T0 = Date.UTC(2026, 11, 6, 9, 0, 0);
const at = (minutes = 0) => new Date(T0 + minutes * 60000).toISOString();

let ctx;
let A;
let B;
const models = () => db.getModels();
beforeAll(async () => {
  await resetDatabase();
  ctx = dbApp({ clock: createClock(T0) });
  A = await shop('Support Shop');
  B = await shop('Other Shop');
}, 180000);
afterAll(() => db.closeDatabase());

// A business with an owner and an associate, the owner's phone registered.
async function shop(name) {
  const body = signupBody({ businessName: name });
  const { agent, res } = await signUpOwner(ctx.app, ctx.config, body);
  const businessId = res.body.businesses[0].id;
  const device = await agent.registerIn(businessId);
  const owner = { phone: agent, businessId, deviceId: device.deviceId, userId: res.body.user.id, password: body.password, number: res.body.user.phone, email: body.email };
  const staffNumber = signupBody().phone;
  const added = await agent.post('/api/team').set(biz(businessId)).send({ name: `${name} Seller`, phone: staffNumber, role: 'associate' });
  return { name, businessId, owner, staffNumber: added.body.member.phone };
}

function push(who, ops) { return who.phone.post('/api/sync/push').set(biz(who.businessId)).send({ deviceId: who.deviceId, operations: ops }); }
const op = (type, payload) => ({ opId: randomUUID(), type, recordedOnline: false, payload });

// Runs a script with the test database; returns { code, lines }.
async function run(script, argv, extra = {}) {
  const lines = [];
  const code = await script({
    argv, models: models(), sequelize: db.getSequelize(), runTransaction: db.runTransaction, storage: ctx.deps.photoStorage,
    now: new Date(T0), user: 'test-developer', print: (l) => lines.push(l), ...extra,
  });
  return { code, lines, text: lines.join('\n') };
}

describe('every support script', () => {
  test('refuses to run without --reason, and changes nothing', async () => {
    const before = await models().SupportAction.count();
    const scripts = [
      [find, ['--phone', A.owner.number]],
      [counts, []],
      [resetOwnerPassword, ['--business', A.businessId, '--confirm-phone', A.owner.number]],
      [rebuildBalances, ['--business', A.businessId, '--backup-taken', localToday(new Date(T0))]],
      [purgeClosed, []],
    ];
    for (const [script, argv] of scripts) {
      for (const reason of [[], ['--reason'], ['--reason', '  '], ['--reason', 'x'.repeat(201)]]) {
        const { code, lines } = await run(script, [...argv, ...reason]);
        expect([code, lines]).toEqual([1, [expect.stringMatching(/--reason .* is required/)]]);
      }
    }
    expect(await models().SupportAction.count()).toBe(before);
    // The owner's password still works (nothing was reset).
    const { res } = await signInAgent(ctx.app, ctx.config, A.owner.number, A.owner.password);
    expect(res.status).toBe(200);
  });
});

describe('support:find', () => {
  test('finds a person by phone (local form) or email: businesses, team and phones, no customer data; the look-up is recorded', async () => {
    await A.owner.phone.post('/api/practice/open').set(biz(A.businessId)); // a practice shop: left out
    await push(A.owner, [op('customer.upsert', { customerId: randomUUID(), baseVersion: null, fields: { name: 'Secret Customer', phone: '0245550000' } })]);

    const local = `0${A.owner.number.slice(4)}`;
    const byPhone = await run(find, ['--phone', local, '--reason', 'She called about sync']);
    expect(byPhone.code).toBe(0);
    expect(byPhone.text).toContain(A.businessId);
    expect(byPhone.text).toContain('"Support Shop" (active)');
    expect(byPhone.text).toMatch(/this person: owner, active/);
    expect(byPhone.text).toMatch(/associate +active +Support Shop Seller/);
    expect(byPhone.text).toMatch(/phones: 1 active/);
    expect(byPhone.text).not.toContain(B.businessId);
    // No customer data, no other people's numbers or emails, no practice shop.
    expect(byPhone.text).not.toMatch(/Secret Customer|\+23324555|@/);
    expect(byPhone.text).not.toContain(A.staffNumber);
    const practice = await models().Business.findOne({ where: { practiceForBusinessId: A.businessId } });
    expect(byPhone.text).not.toContain(practice.id);

    const byEmail = await run(find, ['--email', A.owner.email.toUpperCase(), '--reason', 'Email check']);
    expect(byEmail.text).toContain(A.businessId);

    const logs = await models().SupportAction.findAll({ where: { action: 'find' }, order: [['reason', 'DESC']] });
    expect(logs.map((l) => [l.userId, l.performedBy, l.reason, l.details])).toEqual([
      [A.owner.userId, 'test-developer', 'She called about sync', { searchedBy: 'phone', businessIds: [A.businessId] }],
      [A.owner.userId, 'test-developer', 'Email check', { searchedBy: 'email', businessIds: [A.businessId] }],
    ]);
  });

  test('nobody found, a bad number, or both --phone and --email: exit 1, nothing recorded', async () => {
    const before = await models().SupportAction.count();
    expect((await run(find, ['--email', 'nobody@example.test', '--reason', 'Looking'])).code).toBe(1);
    expect((await run(find, ['--phone', '12', '--reason', 'Looking'])).code).toBe(1);
    expect((await run(find, ['--phone', A.owner.number, '--email', A.owner.email, '--reason', 'Looking'])).code).toBe(1);
    expect(await models().SupportAction.count()).toBe(before);
  });
});

describe('support:counts', () => {
  test('counts businesses, people, phones and today\'s records, leaving practice shops out', async () => {
    let numbers;
    const { code, text } = await run(counts, ['--reason', 'Weekly numbers'], { onCounts: (n) => { numbers = n; } });
    expect(code).toBe(0);
    expect(numbers).toMatchObject({ activeBusinesses: 2, closingBusinesses: 0, activePhones: 2, phonesSeenLast7Days: 2 });
    expect(numbers.recordsSyncedToday).toBeGreaterThanOrEqual(1);
    expect(text).toMatch(/Businesses: 2 active, 0 closing/);
    // Read only: nothing recorded.
    expect(await models().SupportAction.count({ where: { action: 'counts' } })).toBe(0);
  });
});

describe('support:reset-owner-password', () => {
  test('refused unless --confirm-phone is the owner\'s own number; never for a practice shop', async () => {
    const before = await models().SupportAction.count();
    const practice = await models().Business.findOne({ where: { practiceForBusinessId: A.businessId } });
    expect((await run(resetOwnerPassword, ['--business', A.businessId, '--confirm-phone', B.owner.number, '--reason', 'Locked out'])).text).toMatch(/not this business owner's phone/);
    expect((await run(resetOwnerPassword, ['--business', A.businessId, '--confirm-phone', A.staffNumber, '--reason', 'Locked out'])).code).toBe(1);
    expect((await run(resetOwnerPassword, ['--business', practice.id, '--confirm-phone', A.owner.number, '--reason', 'Locked out'])).text).toMatch(/practice shop/);
    expect((await run(resetOwnerPassword, ['--business', randomUUID(), '--confirm-phone', A.owner.number, '--reason', 'Locked out'])).text).toMatch(/no such business/);
    expect(await models().SupportAction.count()).toBe(before);
  });

  test('a temporary password, printed once; every sign-in ends; she must choose her own; recorded without the password', async () => {
    expect((await A.owner.phone.get('/api/auth/me').set(XHR)).status).toBe(200);
    const { code, lines } = await run(resetOwnerPassword, ['--business', A.businessId, '--confirm-phone', A.owner.number, '--reason', 'Confirmed in person at the market']);
    expect(code).toBe(0);
    const temporary = lines.map((l) => l.trim()).find((l) => /^[a-z2-9]{5}-[a-z2-9]{5}$/.test(l));
    expect(temporary).toBeDefined();

    // Her old sign-in has ended; the old password no longer works; the temporary one does.
    expect((await A.owner.phone.get('/api/auth/me').set(XHR)).status).toBe(401);
    expect((await signInAgent(ctx.app, ctx.config, A.owner.number, A.owner.password)).res.status).toBe(401);
    const { res } = await signInAgent(ctx.app, ctx.config, A.owner.number, temporary);
    expect(res.status).toBe(200);
    expect(res.body.user.mustChangePassword).toBe(true);

    const log = await models().SupportAction.findOne({ where: { action: 'reset_owner_password' } });
    expect(log).toMatchObject({ businessId: A.businessId, userId: A.owner.userId, performedBy: 'test-developer', reason: 'Confirmed in person at the market' });
    expect(JSON.stringify(log.toJSON())).not.toContain(temporary);
    expect(await models().ChangeLog.count({ where: { businessId: A.businessId, entity: 'membership' } })).toBeGreaterThanOrEqual(1);
  });
});

describe('support:rebuild-balances', () => {
  let customerId;
  beforeAll(async () => {
    customerId = randomUUID();
    const results = (await push(B.owner, [
      op('customer.upsert', { customerId, baseVersion: null, fields: { name: 'Esi' } }),
      op('openingDebt.create', { openingDebtId: randomUUID(), customerId, amountMinor: 30000, owedSince: '2026-11-20', note: null, recordedAt: at(-30) }),
      op('repayment.create', { repaymentId: randomUUID(), receiptNumber: `${(await models().Device.findByPk(B.owner.deviceId)).deviceCode}-0001`, customerId, amountMinor: 5000, method: 'cash', recordedAt: at(-10) }),
    ])).body.results;
    expect(results.map((r) => r.status)).toEqual(['saved', 'saved', 'saved']);
  });

  test('refused without today\'s backup, for an unknown business or a practice shop; nothing wrong means nothing changed', async () => {
    const before = await models().SupportAction.count();
    expect((await run(rebuildBalances, ['--business', B.businessId, '--backup-taken', '2026-01-01', '--reason', 'Fix'])).text).toMatch(/backup/);
    expect((await run(rebuildBalances, ['--business', randomUUID(), '--backup-taken', localToday(new Date(T0)), '--reason', 'Fix'])).text).toMatch(/no such business/);
    const practice = await models().Business.findOne({ where: { practiceForBusinessId: A.businessId } });
    expect((await run(rebuildBalances, ['--business', practice.id, '--backup-taken', localToday(new Date(T0)), '--reason', 'Fix'])).text).toMatch(/practice shop/);
    const fine = await run(rebuildBalances, ['--business', B.businessId, '--backup-taken', localToday(new Date(T0)), '--reason', 'Fix']);
    expect([fine.code, fine.text]).toEqual([0, expect.stringMatching(/nothing wrong/)]);
    expect(await models().SupportAction.count()).toBe(before);
  });

  test('repairs a broken balance and its worked-out rows from the permanent records; phones pull the fix; recorded', async () => {
    const sequelize = db.getSequelize();
    const pull = async () => (await B.owner.phone.get('/api/sync/pull?since=0&limit=500').set(biz(B.businessId))).body.rows
      .find((r) => r.type === 'customer' && r.data.id === customerId);
    const seqBefore = (await pull()).serverSeq;
    const permanent = async () => [await models().OpeningDebt.count({ where: { customerId } }), await models().Repayment.count({ where: { customerId } })];
    const records = await permanent();

    // Break it (as a bug might): the cached balance and a debt lot.
    await sequelize.query('UPDATE Customer SET balanceMinor = 99 WHERE id = ?', { replacements: [customerId] });
    await sequelize.query('UPDATE DebtLot SET outstandingMinor = 1 WHERE customerId = ?', { replacements: [customerId] });
    expect((await checkBalances(sequelize, { businessId: B.businessId })).length).toBeGreaterThan(0);
    expect(await checkBalances(sequelize, { businessId: A.businessId })).toEqual([]); // the other business is fine

    const { code, text } = await run(rebuildBalances, ['--business', B.businessId, '--backup-taken', localToday(new Date(T0)), '--reason', 'check:balances reported a difference']);
    expect(code).toBe(0);
    expect(text).toMatch(/1 customer\(s\) to rebuild/);
    expect(text).toMatch(/balance corrected/);
    expect(await checkBalances(sequelize)).toEqual([]);
    expect(Number((await models().Customer.findByPk(customerId)).balanceMinor)).toBe(25000);
    expect(await permanent()).toEqual(records); // permanent records untouched

    const row = await pull();
    expect(row.data.balanceMinor).toBe(25000);
    expect(row.serverSeq).toBeGreaterThan(seqBefore);

    const log = await models().SupportAction.findOne({ where: { action: 'rebuild_balance' } });
    expect(log).toMatchObject({ businessId: B.businessId, performedBy: 'test-developer', reason: 'check:balances reported a difference' });
    expect(log.details).toMatchObject({ customerId, balanceBeforeMinor: 99, balanceAfterMinor: 25000, balanceChanged: true });
  });
});
