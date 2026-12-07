// Business isolation (BE4): two businesses, A and B, each with an owner, an
// active staff member, a pending invitation and a removed member. Every
// business endpoint is tried with the OTHER business's IDs, and must answer
// exactly like a record that doesn't exist (404, same body as a random ID),
// changing nothing. Straight in MySQL, the composite foreign keys must refuse
// a row in A that points at B's people.
//
// Every route marked `business: true` in the registry MUST have a case in
// CASES below: later tasks add theirs, or this file fails.

const request = require('supertest');
const { randomUUID } = require('node:crypto');
const db = require('../../src/db');
const { routes } = require('../../src/routes');
const { resetDatabase, dbApp, signUpOwner, signInAgent, signupBody } = require('../helpers/dbApp');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const biz = (businessId) => ({ ...XHR, 'X-Business': businessId });
const RANDOM_ID = '7f1e2d3c-4b5a-4968-8776-655443322110';
const PHOTO = require('node:fs').readFileSync(require('node:path').join(__dirname, '../fixtures/photos/canvas.jpg'));
const OTHER_PHOTO = require('node:fs').readFileSync(require('node:path').join(__dirname, '../fixtures/photos/canvas.webp'));

let ctx;
let A;
let B;

// Builds one business: an owner, an active staff member, a pending
// invitation (for a separate existing account) and a removed member.
async function buildBusiness(label) {
  const { agent, body, res } = await signUpOwner(ctx.app, ctx.config, { businessName: `Shop ${label}`, name: `Owner ${label}` });
  const businessId = res.body.businesses[0].id;
  const add = (name, phone) => agent.post('/api/team').set(biz(businessId)).send({ name, phone, role: 'associate' });

  const staffPhone = signupBody().phone;
  const staff = await add(`Staff ${label}`, staffPhone);
  const invitee = await signUpOwner(ctx.app, ctx.config, { name: `Invitee ${label}` });
  const invited = await add(`Invited ${label}`, invitee.body.phone);
  const removed = await add(`Removed ${label}`, signupBody().phone);
  await agent.delete(`/api/team/${removed.body.member.membershipId}`).set(biz(businessId));
  const ownerDevice = await agent.registerIn(businessId);
  const productId = randomUUID();
  const sizeId = randomUUID();
  await agent.post('/api/sync/push').set(biz(businessId)).send({
    deviceId: ownerDevice.deviceId,
    operations: [
      { opId: randomUUID(), type: 'product.upsert', payload: { productId, baseVersion: null, fields: { name: `Sandal ${label}`, type: 'shoes', unit: 'pair', retailMinor: 12000, costMinor: 8000 } } },
      { opId: randomUUID(), type: 'size.upsert', payload: { sizeId, productId, baseVersion: null, fields: { label: '40', sortOrder: 0 } } },
    ],
  });
  const locationId = (await db.getModels().Location.findOne({ where: { businessId } })).id;
  const movementId = randomUUID();
  await agent.post('/api/sync/push').set(biz(businessId)).send({
    deviceId: ownerDevice.deviceId,
    operations: [{ opId: randomUUID(), type: 'stock.create', payload: { movementId, type: 'opening', locationId, productId, sizeId, quantityUnits: 5, recordedAt: new Date().toISOString() } }],
  });
  const customerId = randomUUID();
  const saleId = randomUUID();
  const saleItemId = randomUUID();
  await agent.post('/api/sync/push').set(biz(businessId)).send({
    deviceId: ownerDevice.deviceId,
    operations: [
      { opId: randomUUID(), type: 'customer.upsert', payload: { customerId, baseVersion: null, fields: { name: `Customer ${label}` } } },
      { opId: randomUUID(), type: 'sale.create', payload: {
        saleId, receiptNumber: `${ownerDevice.deviceCode}-0001`, locationId, customerId, priceType: 'retail',
        items: [{ itemId: saleItemId, productId, sizeId, quantityUnits: 1, productVersion: 1, sizeVersion: 1, setPriceMinor: 12000, agreedPriceMinor: 12000, lineTotalMinor: 12000 }],
        payments: [], subtotalMinor: 12000, paidMinor: 0, creditMinor: 12000, recordedAt: new Date().toISOString(),
      } },
    ],
  });
  // BE6.5: a photo, used by the product.
  const photoId = randomUUID();
  await agent.put(`/api/photos/${photoId}`).set({ ...biz(businessId), 'Content-Type': 'image/jpeg' }).send(PHOTO);
  await agent.post('/api/sync/push').set(biz(businessId)).send({
    deviceId: ownerDevice.deviceId,
    operations: [{ opId: randomUUID(), type: 'product.upsert', payload: { productId, baseVersion: 1, fields: { photoId } } }],
  });
  // BE11: a category and an expense.
  const expenseCategoryId = randomUUID();
  const expenseId = randomUUID();
  await agent.post('/api/sync/push').set(biz(businessId)).send({
    deviceId: ownerDevice.deviceId,
    operations: [
      { opId: randomUUID(), type: 'expenseCategory.upsert', payload: { categoryId: expenseCategoryId, baseVersion: null, fields: { name: `Levy ${label}` } } },
      { opId: randomUUID(), type: 'expense.create', payload: { expenseId, locationId, categoryId: expenseCategoryId, amountMinor: 500, method: 'cash', recordedAt: new Date().toISOString() } },
    ],
  });
  // BE12: a close of today.
  const dayCloseId = randomUUID();
  await agent.post('/api/sync/push').set(biz(businessId)).send({
    deviceId: ownerDevice.deviceId,
    operations: [{ opId: randomUUID(), type: 'dayClose.create', payload: {
      dayCloseId, locationId, businessDate: require('../../src/lib/time').dateIn('Africa/Accra', ctx.clock.now()),
      lines: [{ method: 'cash', expectedMinor: 500, countedMinor: 500 }], recordedAt: new Date(ctx.clock.now()).toISOString(),
    } }],
  });
  const repaymentId = randomUUID();
  await agent.post('/api/sync/push').set(biz(businessId)).send({
    deviceId: ownerDevice.deviceId,
    operations: [{ opId: randomUUID(), type: 'repayment.create', payload: {
      repaymentId, receiptNumber: `${ownerDevice.deviceCode}-0002`, customerId, amountMinor: 2000, method: 'cash', recordedAt: new Date().toISOString(),
    } }],
  });

  // BE16: both businesses also have a practice shop.
  const practiceId = (await agent.post('/api/practice/open').set(biz(businessId))).body.practice.businessId;

  return {
    label, agent, businessId, ownerId: res.body.user.id, ownerPhone: body.phone, ownerPassword: body.password,
    staffId: staff.body.member.membershipId, staffPhone, staffTemp: staff.body.temporaryPassword,
    invitedId: invited.body.member.membershipId, invitee,
    removedId: removed.body.member.membershipId,
    memberIds: [staff.body.member.membershipId, invited.body.member.membershipId, removed.body.member.membershipId],
    deviceId: ownerDevice.deviceId, deviceCode: ownerDevice.deviceCode, productId, sizeId, locationId, movementId, customerId, saleId, saleItemId, repaymentId, photoId, expenseCategoryId, expenseId, dayCloseId, practiceId,
  };
}

beforeAll(async () => {
  await resetDatabase();
  ctx = dbApp();
  A = await buildBusiness('A');
  B = await buildBusiness('B');
}, 120000);
afterAll(() => db.closeDatabase());

// Sends a request as `who` (an agent) and returns { status, body }.
async function call(agent, method, url, headers, body) {
  const res = await agent[method.toLowerCase()](url).set(headers).send(body ?? undefined);
  return { status: res.status, body: res.body };
}

// Expects B's ID used from A to be answered EXACTLY like an unknown ID.
async function expectSameAsUnknown(method, urlFor, body, bId = B.staffId) {
  const withB = await call(A.agent, method, urlFor(bId), biz(A.businessId), body);
  const withRandom = await call(A.agent, method, urlFor(RANDOM_ID), biz(A.businessId), body);
  expect(withB).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
  expect(withB).toEqual(withRandom);
}

// One case per business route: what A tries against B, and the proof that
// nothing of B's changed.
const CASES = {
  'POST /api/sync/push': async () => {
    // A's settings.update changes A only; B's settings are untouched.
    const bBefore = await db.getModels().BusinessSettings.findByPk(B.businessId);
    const res = await A.agent.post('/api/sync/push').set(biz(A.businessId)).send({
      deviceId: A.deviceId,
      operations: [{ opId: randomUUID(), type: 'settings.update', payload: { baseVersion: 1, changes: { businessName: 'Changed by A' } } }],
    });
    expect(res.body.results[0].status).toBe('saved');
    const bAfter = await db.getModels().BusinessSettings.findByPk(B.businessId);
    expect([bAfter.businessName, bAfter.version]).toEqual([bBefore.businessName, bBefore.version]);

    // A's product and size operations naming B's product or size: B's records never change.
    const productBefore = await db.getModels().Product.findByPk(B.productId);
    const sizeBefore = await db.getModels().ProductSize.findByPk(B.sizeId);
    const tries = await A.agent.post('/api/sync/push').set(biz(A.businessId)).send({
      deviceId: A.deviceId,
      operations: [
        { opId: randomUUID(), type: 'product.upsert', payload: { productId: B.productId, baseVersion: 1, fields: { retailMinor: 1 } } },
        { opId: randomUUID(), type: 'product.upsert', payload: { productId: B.productId, baseVersion: null, fields: { name: 'Taken over', type: 'other', unit: 'piece', retailMinor: 1, costMinor: 1 } } },
        { opId: randomUUID(), type: 'size.upsert', payload: { sizeId: randomUUID(), productId: B.productId, baseVersion: null, fields: { label: 'X', sortOrder: 0 } } },
        { opId: randomUUID(), type: 'size.upsert', payload: { sizeId: B.sizeId, productId: A.productId, baseVersion: 1, fields: { label: 'X' } } },
      ],
    });
    // An edit of B's product answers exactly like an unknown product; a NEW
    // product with B's (random, unguessable) ID is refused without saying more.
    expect(tries.body.results.map((r) => r.error.code)).toEqual(['NOT_FOUND', 'ID_TAKEN', 'NOT_FOUND', 'NOT_FOUND']);
    const productAfter = await db.getModels().Product.findByPk(B.productId);
    const sizeAfter = await db.getModels().ProductSize.findByPk(B.sizeId);
    expect([productAfter.name, productAfter.version, productAfter.businessId]).toEqual([productBefore.name, productBefore.version, B.businessId]);
    expect([sizeAfter.label, sizeAfter.version, sizeAfter.productId]).toEqual([sizeBefore.label, sizeBefore.version, B.productId]);

    // BE10: a return from A naming B's sale (or B's sale line): answered like an
    // unknown sale, nothing of B's changes (no correction, no stock movement).
    const correctionsBefore = await db.getModels().Correction.count({ where: { businessId: B.businessId } });
    const movementsBefore = await db.getModels().StockMovement.count({ where: { businessId: B.businessId } });
    const returnTry = await A.agent.post('/api/sync/push').set(biz(A.businessId)).send({
      deviceId: A.deviceId,
      operations: [{ opId: randomUUID(), type: 'correction.create', payload: {
        correctionId: randomUUID(), type: 'return', receiptNumber: `${A.deviceCode}-0090`, locationId: A.locationId, saleId: B.saleId, customerId: null,
        reason: 'wrong_size', items: [{ itemId: randomUUID(), saleItemId: B.saleItemId, quantityUnits: 1, priceMinor: 12000, condition: 'restock' }],
        valueInMinor: 12000, debtReducedMinor: 0, refundMinor: 12000, refundMethod: 'cash', keptAsCreditMinor: 0, noRefundMinor: 0, recordedAt: new Date().toISOString(),
      } }],
    });
    expect(returnTry.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'NOT_FOUND' } });
    // An exchange of A's own sale sending out B's product: answered like an unknown product.
    const aOwnSale = await db.getModels().Sale.findOne({ where: { id: A.saleId }, include: [{ model: db.getModels().SaleItem, as: 'items' }] });
    const exchangeTry = await A.agent.post('/api/sync/push').set(biz(A.businessId)).send({
      deviceId: A.deviceId,
      operations: [{ opId: randomUUID(), type: 'correction.create', payload: {
        correctionId: randomUUID(), type: 'exchange', receiptNumber: `${A.deviceCode}-0091`, locationId: A.locationId, saleId: A.saleId, customerId: A.customerId,
        reason: 'wrong_item', items: [{ itemId: randomUUID(), saleItemId: aOwnSale.items[0].id, quantityUnits: 1, priceMinor: 12000, condition: 'restock' }],
        outItems: [{ itemId: randomUUID(), productId: B.productId, sizeId: B.sizeId, quantityUnits: 1, productVersion: 1, sizeVersion: 1, setPriceMinor: 12000, agreedPriceMinor: 12000, lineTotalMinor: 12000 }],
        valueInMinor: 12000, valueOutMinor: 12000, debtReducedMinor: 0, refundMinor: 0, refundMethod: null, keptAsCreditMinor: 0, noRefundMinor: 0,
        extraPaidMinor: 0, extraPaidMethod: null, extraCreditMinor: 0, recordedAt: new Date().toISOString(),
      } }],
    });
    expect(exchangeTry.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'NOT_FOUND' } });
    expect(await db.getModels().Correction.count({ where: { businessId: B.businessId } })).toBe(correctionsBefore);
    expect(await db.getModels().StockMovement.count({ where: { businessId: B.businessId } })).toBe(movementsBefore);

    // BE11: A naming B's category, editing it, or reversing B's expense: like unknown ones; B unchanged.
    const bCategory = await db.getModels().ExpenseCategory.findByPk(B.expenseCategoryId, { raw: true });
    const expenseTries = await A.agent.post('/api/sync/push').set(biz(A.businessId)).send({
      deviceId: A.deviceId,
      operations: [
        { opId: randomUUID(), type: 'expense.create', payload: { expenseId: randomUUID(), locationId: A.locationId, categoryId: B.expenseCategoryId, amountMinor: 100, method: 'cash', recordedAt: new Date().toISOString() } },
        { opId: randomUUID(), type: 'expenseCategory.upsert', payload: { categoryId: B.expenseCategoryId, baseVersion: 1, fields: { name: 'Taken over' } } },
        { opId: randomUUID(), type: 'expense.create', payload: { expenseId: randomUUID(), locationId: A.locationId, correctsExpenseId: B.expenseId, correctionReason: 'x', recordedAt: new Date().toISOString() } },
      ],
    });
    expect(expenseTries.body.results.map((r) => r.error.code)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND']);
    expect(await db.getModels().ExpenseCategory.findByPk(B.expenseCategoryId, { raw: true })).toEqual(bCategory);
    expect(await db.getModels().Expense.count({ where: { correctsExpenseId: B.expenseId } })).toBe(0);

    // BE12: A closing a day of B's shop, or "closing again" B's close: like unknown ones; B unchanged.
    const today = require('../../src/lib/time').dateIn('Africa/Accra', ctx.clock.now());
    const closeAt = new Date(ctx.clock.now()).toISOString();
    const closesBefore = await db.getModels().DayClose.count({ where: { businessId: B.businessId } });
    const closeTries = await A.agent.post('/api/sync/push').set(biz(A.businessId)).send({
      deviceId: A.deviceId,
      operations: [
        { opId: randomUUID(), type: 'dayClose.create', payload: { dayCloseId: randomUUID(), locationId: B.locationId, businessDate: today, lines: [{ method: 'cash', expectedMinor: 0, countedMinor: 0 }], recordedAt: closeAt } },
        { opId: randomUUID(), type: 'dayClose.create', payload: { dayCloseId: randomUUID(), locationId: A.locationId, businessDate: today, lines: [{ method: 'cash', expectedMinor: 0, countedMinor: 0 }], replacesDayCloseId: B.dayCloseId, replaceReason: 'x', recordedAt: closeAt } },
      ],
    });
    expect(closeTries.body.results.map((r) => r.error.code)).toEqual(['NOT_FOUND', 'NOT_FOUND']);
    expect(await db.getModels().DayClose.count({ where: { businessId: B.businessId } })).toBe(closesBefore);

    // Stock operations naming B's product, size or shop: answered like unknown ones, B's stock untouched.
    const { StockMovement, StockCount } = db.getModels();
    const bMovements = await StockMovement.count({ where: { businessId: B.businessId } });
    const now = new Date().toISOString();
    const stockTries = await A.agent.post('/api/sync/push').set(biz(A.businessId)).send({
      deviceId: A.deviceId,
      operations: [
        { opId: randomUUID(), type: 'stock.create', payload: { movementId: randomUUID(), type: 'removal', reason: 'lost', locationId: A.locationId, productId: B.productId, sizeId: B.sizeId, quantityUnits: 1, recordedAt: now } },
        { opId: randomUUID(), type: 'stock.create', payload: { movementId: randomUUID(), type: 'restock', locationId: B.locationId, productId: A.productId, sizeId: A.sizeId, quantityUnits: 1, recordedAt: now } },
        { opId: randomUUID(), type: 'stockCount.create', payload: { countId: randomUUID(), locationId: A.locationId, productId: B.productId, sizeId: B.sizeId, countedUnits: 0, baselineUnits: 0, baselineCursor: 0, recordedAt: now } },
        { opId: randomUUID(), type: 'stock.create', payload: { movementId: B.movementId, type: 'restock', locationId: A.locationId, productId: A.productId, sizeId: A.sizeId, quantityUnits: 1, recordedAt: now } },
      ],
    });
    expect(stockTries.body.results.map((r) => r.error.code)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'ID_TAKEN']);
    expect(await StockMovement.count({ where: { businessId: B.businessId } })).toBe(bMovements);
    expect(await StockCount.count({ where: { businessId: B.businessId } })).toBe(0);
    expect((await StockMovement.findByPk(B.movementId)).businessId).toBe(B.businessId);

    // Sales naming B's product, customer or shop: answered like unknown ones; B's customer balance untouched.
    const { Customer, Sale } = db.getModels();
    const bBalance = (await Customer.findByPk(B.customerId)).balanceMinor;
    const aSale = (fields, itemFields = {}) => ({ opId: randomUUID(), type: 'sale.create', payload: {
      saleId: randomUUID(), receiptNumber: `${A.deviceCode}-${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`, locationId: A.locationId, customerId: null, priceType: 'retail',
      items: [{ itemId: randomUUID(), productId: A.productId, sizeId: A.sizeId, quantityUnits: 1, productVersion: 1, sizeVersion: 1, setPriceMinor: 12000, agreedPriceMinor: 12000, lineTotalMinor: 12000, ...itemFields }],
      payments: [], subtotalMinor: 12000, paidMinor: 0, creditMinor: 12000, recordedAt: now, ...fields,
    } });
    const saleTries = await A.agent.post('/api/sync/push').set(biz(A.businessId)).send({
      deviceId: A.deviceId,
      operations: [
        aSale({ customerId: B.customerId }),
        aSale({ customerId: null, paidMinor: 12000, creditMinor: 0, payments: [{ paymentId: randomUUID(), method: 'cash', amountMinor: 12000 }] }, { productId: B.productId, sizeId: B.sizeId }),
        aSale({ customerId: null, paidMinor: 12000, creditMinor: 0, locationId: B.locationId, payments: [{ paymentId: randomUUID(), method: 'cash', amountMinor: 12000 }] }),
        aSale({ customerId: null, paidMinor: 12000, creditMinor: 0, saleId: B.saleId, payments: [{ paymentId: randomUUID(), method: 'cash', amountMinor: 12000 }] }),
      ],
    });
    expect(saleTries.body.results.map((r) => r.error.code)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'ID_TAKEN']);
    expect((await Customer.findByPk(B.customerId)).balanceMinor).toBe(bBalance);
    expect(await Sale.count({ where: { businessId: B.businessId } })).toBe(1);

    // Debts naming B's customer or reversing B's repayment: answered like unknown ones; B's balance untouched.
    const debtBalance = (await Customer.findByPk(B.customerId)).balanceMinor;
    const debtTries = await A.agent.post('/api/sync/push').set(biz(A.businessId)).send({
      deviceId: A.deviceId,
      operations: [
        { opId: randomUUID(), type: 'repayment.create', payload: { repaymentId: randomUUID(), receiptNumber: `${A.deviceCode}-777001`, customerId: B.customerId, amountMinor: 100, method: 'cash', recordedAt: now } },
        { opId: randomUUID(), type: 'repayment.create', payload: { repaymentId: randomUUID(), receiptNumber: `${A.deviceCode}-777002`, customerId: A.customerId, correctsRepaymentId: B.repaymentId, correctionReason: 'x', recordedAt: now } },
        { opId: randomUUID(), type: 'repayment.create', payload: { repaymentId: randomUUID(), receiptNumber: `${A.deviceCode}-777003`, customerId: B.customerId, correctsRepaymentId: B.repaymentId, correctionReason: 'x', recordedAt: now } },
        { opId: randomUUID(), type: 'debtWriteOff.create', payload: { writeOffId: randomUUID(), customerId: B.customerId, amountMinor: 100, reason: 'moved', recordedAt: now } },
        { opId: randomUUID(), type: 'openingDebt.create', payload: { openingDebtId: randomUUID(), customerId: B.customerId, amountMinor: 100, owedSince: '2026-01-01', recordedAt: now } },
        { opId: randomUUID(), type: 'customer.upsert', payload: { customerId: B.customerId, baseVersion: 1, fields: { name: 'Taken over' } } },
      ],
    });
    expect(debtTries.body.results.map((r) => r.error.code)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND']);
    expect((await Customer.findByPk(B.customerId)).balanceMinor).toBe(debtBalance);
    expect((await Customer.findByPk(B.customerId)).name).toBe('Customer B');
  },
  'GET /api/customers/:customerId/history': async () => {
    await expectSameAsUnknown('GET', (id) => `/api/customers/${id}/history`, undefined, B.customerId);
    const own = await A.agent.get(`/api/customers/${A.customerId}/history`).set(biz(A.businessId));
    expect(own.status).toBe(200);
    expect(JSON.stringify(own.body)).not.toContain(B.saleId);
  },
  'GET /api/photos/:photoId': async () => {
    await expectSameAsUnknown('GET', (id) => `/api/photos/${id}`, undefined, B.photoId);
    const own = await A.agent.get(`/api/photos/${A.photoId}`).set(biz(A.businessId));
    expect(own.status).toBe(200);
  },
  'PUT /api/photos/:photoId': async () => {
    // A uploading with B's photoId: refused like any used photo ID (it says
    // nothing about B), and B's photo (row and file) is untouched.
    const bRow = await db.getModels().Photo.findByPk(B.photoId, { raw: true });
    const storage = ctx.deps.photoStorage;
    const bFile = storage.objects.get(bRow.storageKey).bytes;
    for (const bytes of [PHOTO, OTHER_PHOTO]) {
      const res = await A.agent.put(`/api/photos/${B.photoId}`).set({ ...biz(A.businessId), 'Content-Type': 'image/jpeg' }).send(bytes);
      expect([res.status, res.body.error.code]).toEqual([409, 'PHOTO_ID_TAKEN']);
    }
    expect(await db.getModels().Photo.findByPk(B.photoId, { raw: true })).toEqual(bRow);
    expect(Buffer.compare(storage.objects.get(bRow.storageKey).bytes, bFile)).toBe(0);
    expect([...storage.objects.keys()].filter((key) => key.startsWith(`${A.businessId}/${B.photoId}`))).toEqual([]);
    // B still gets its own photo, A still can't.
    expect((await B.agent.get(`/api/photos/${B.photoId}`).set(biz(B.businessId))).status).toBe(200);
    expect((await A.agent.get(`/api/photos/${B.photoId}`).set(biz(A.businessId))).status).toBe(404);
  },
  'GET /api/reports/day': async () => {
    const res = await A.agent.get('/api/reports/day').set(biz(A.businessId));
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body);
    for (const leak of [B.saleId, B.repaymentId, B.expenseId, B.dayCloseId, B.ownerId, B.locationId, 'Sandal B']) expect(text).not.toContain(leak);
    expect(res.body.closes.map((c) => c.id)).toEqual([A.dayCloseId]);
  },
  'GET /api/reports/reminders': async () => {
    // B's customer is due a reminder in B (a debt brought forward from long ago).
    await B.agent.post('/api/sync/push').set(biz(B.businessId)).send({
      deviceId: B.deviceId,
      operations: [{ opId: randomUUID(), type: 'openingDebt.create', payload: { openingDebtId: randomUUID(), customerId: B.customerId, amountMinor: 5000, owedSince: '2026-01-05', recordedAt: new Date().toISOString() } }],
    });
    const bList = await B.agent.get('/api/reports/reminders').set(biz(B.businessId));
    expect(bList.body.customers.map((c) => c.customerId)).toContain(B.customerId);
    // A's list never shows B's customers, and A can't record a reminder for one.
    const aList = await A.agent.get('/api/reports/reminders').set(biz(A.businessId));
    expect(aList.status).toBe(200);
    expect(JSON.stringify(aList.body)).not.toContain(B.customerId);
    expect(JSON.stringify(aList.body)).not.toContain('Customer B');
    const before = await db.getModels().CustomerReminder.count({ where: { businessId: B.businessId } });
    const tried = await A.agent.post('/api/sync/push').set(biz(A.businessId)).send({
      deviceId: A.deviceId,
      operations: [{ opId: randomUUID(), type: 'reminder.record', payload: { reminderId: randomUUID(), customerId: B.customerId, channel: 'whatsapp', recordedAt: new Date().toISOString() } }],
    });
    expect(tried.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'NOT_FOUND' } });
    expect(await db.getModels().CustomerReminder.count({ where: { businessId: B.businessId } })).toBe(before);
  },
  'GET /api/products/:productId/history': async () => {
    await expectSameAsUnknown('GET', (id) => `/api/products/${id}/history`, undefined, B.productId);
    const own = await A.agent.get(`/api/products/${A.productId}/history`).set(biz(A.businessId));
    expect(own.status).toBe(200);
    expect(JSON.stringify(own.body)).not.toContain(B.productId);
  },
  'GET /api/sync/pull': async () => {
    const res = await A.agent.get('/api/sync/pull?since=0').set(biz(A.businessId));
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body);
    for (const leak of [B.businessId, B.ownerId, B.deviceId, B.productId, B.sizeId, B.locationId, B.movementId, B.customerId, B.saleId, B.repaymentId, B.photoId, B.expenseCategoryId, B.expenseId, B.dayCloseId, B.practiceId, 'Levy B', 'Customer B', 'Shop B', 'Owner B', 'Staff B', 'Sandal B', ...B.memberIds]) expect(text).not.toContain(leak);
  },
  'POST /api/devices/challenge': async () => {
    const before = await db.getModels().DeviceChallenge.count({ where: { businessId: B.businessId } });
    expect((await call(A.agent, 'POST', '/api/devices/challenge', biz(B.businessId))).status).toBe(404);
    expect(await db.getModels().DeviceChallenge.count({ where: { businessId: B.businessId } })).toBe(before);
  },
  'POST /api/devices': async () => {
    const before = await db.getModels().Device.count({ where: { businessId: B.businessId } });
    const res = await call(A.agent, 'POST', '/api/devices', biz(B.businessId), { deviceId: randomUUID(), name: 'Sneaky' });
    expect(res.status).toBe(404);
    expect(await db.getModels().Device.count({ where: { businessId: B.businessId } })).toBe(before);
  },
  'GET /api/devices': async () => {
    const own = await A.agent.get('/api/devices').set(biz(A.businessId));
    expect(own.status).toBe(200);
    const text = JSON.stringify(own.body);
    for (const leak of [B.deviceId, B.ownerId, `"${B.deviceCode}"`]) expect(text).not.toContain(leak);
  },
  'DELETE /api/devices/:deviceId': async () => {
    await expectSameAsUnknown('DELETE', (id) => `/api/devices/${id}`, undefined, B.deviceId);
    expect((await db.getModels().Device.findByPk(B.deviceId)).isActive).toBe(true);
  },
  'PATCH /api/business/locale': async () => {
    const before = await db.getModels().Business.findByPk(B.businessId);
    const res = await call(A.agent, 'PATCH', '/api/business/locale', biz(B.businessId), { timezone: 'Africa/Accra' });
    expect(res).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
    const after = await db.getModels().Business.findByPk(B.businessId);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  },
  'POST /api/business/close': async () => {
    // A's owner naming B's business (with B's own name and A's password): like an unknown business; B stays open.
    const res = await call(A.agent, 'POST', '/api/business/close', biz(B.businessId), { currentPassword: A.ownerPassword, confirmName: 'Shop B' });
    expect(res).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
    expect((await db.getModels().Business.findByPk(B.businessId)).status).toBe('active');
  },
  'DELETE /api/business/close': async () => {
    const res = await call(A.agent, 'DELETE', '/api/business/close', biz(B.businessId));
    expect(res).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
  },
  'GET /api/export/:kind.csv': async () => {
    expect(await call(A.agent, 'GET', '/api/export/customers.csv', biz(B.businessId))).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
    // A's own files never contain anything of B's.
    for (const kind of ['products', 'customers', 'sales?from=2026-01-01&to=2026-12-31', 'repayments?from=2026-01-01&to=2026-12-31', 'expenses?from=2026-01-01&to=2026-12-31']) {
      const [name, query] = kind.split('?');
      const own = await A.agent.get(`/api/export/${name}.csv${query ? `?${query}` : ''}`).set(biz(A.businessId));
      expect(own.status).toBe(200);
      for (const leak of ['Customer B', 'Sandal B', 'Levy B', 'Owner B', B.ownerPhone]) expect(own.text).not.toContain(leak);
    }
  },
  'POST /api/practice/open': async () => {
    expect(await call(A.agent, 'POST', '/api/practice/open', biz(B.businessId))).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
    expect((await A.agent.post('/api/practice/open').set(biz(A.businessId))).body.practice.businessId).toBe(A.practiceId);
    // B's practice shop is as closed to A as B itself.
    expect((await A.agent.get('/api/sync/pull?since=0&practiceNumber=1').set(biz(B.practiceId))).status).toBe(404);
  },
  'POST /api/practice/reset': async () => {
    for (const id of [B.businessId, B.practiceId]) {
      expect(await call(A.agent, 'POST', '/api/practice/reset', biz(id))).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
    }
    // A resetting its own leaves B's practice shop alone.
    const samples = () => db.getModels().Product.findAll({ where: { businessId: B.practiceId }, attributes: ['id'], order: ['id'], raw: true });
    const before = await samples();
    expect((await A.agent.post('/api/practice/reset').set(biz(A.businessId))).status).toBe(200);
    expect(await samples()).toEqual(before);
  },
  'GET /api/team': async () => {
    const own = await A.agent.get('/api/team').set(biz(A.businessId));
    const text = JSON.stringify(own.body);
    for (const leak of [B.businessId, B.ownerId, B.ownerPhone, 'Owner B', 'Staff B', 'Invited B', 'Removed B', ...B.memberIds]) {
      expect(text).not.toContain(leak);
    }
  },
  'POST /api/team': async () => {
    const before = await db.getModels().Membership.count({ where: { businessId: B.businessId } });
    const res = await call(A.agent, 'POST', '/api/team', biz(B.businessId), { name: 'Sneaky', phone: signupBody().phone, role: 'manager' });
    expect(res.status).toBe(404);
    expect(await db.getModels().Membership.count({ where: { businessId: B.businessId } })).toBe(before);
  },
  'PATCH /api/team/:membershipId': async () => {
    await expectSameAsUnknown('PATCH', (id) => `/api/team/${id}`, { role: 'manager' });
    expect((await db.getModels().Membership.findByPk(B.staffId)).role).toBe('associate');
  },
  'POST /api/team/:membershipId/reset-password': async () => {
    await expectSameAsUnknown('POST', (id) => `/api/team/${id}/reset-password`);
    // B's staff member still signs in with the same temporary password.
    expect((await signInAgent(ctx.app, ctx.config, B.staffPhone, B.staffTemp)).res.status).toBe(200);
  },
  'DELETE /api/team/:membershipId': async () => {
    await expectSameAsUnknown('DELETE', (id) => `/api/team/${id}`);
    expect((await db.getModels().Membership.findByPk(B.staffId)).isActive).toBe(true);
  },
};

describe('every business route has an isolation case', () => {
  test('no route marked business: true is missing from CASES', () => {
    const businessRoutes = routes.filter((r) => r.business).map((r) => `${r.method} ${r.path}`).sort();
    expect(Object.keys(CASES).sort()).toEqual(businessRoutes);
  });
});

describe("A's people against B's records", () => {
  test.each(Object.keys(CASES))('%s', async (key) => {
    await CASES[key]();
  });

  test("X-Business set to B gives the same 404 as a random business, on every business route", async () => {
    for (const route of routes.filter((r) => r.business)) {
      const url = route.path.replace(':membershipId', B.staffId).replace(':deviceId', B.deviceId).replace(':productId', B.productId).replace(':customerId', B.customerId);
      const body = route.method === 'GET' || route.method === 'DELETE' ? undefined : { name: 'X', phone: '0201112233', role: 'manager' };
      const withB = await call(A.agent, route.method, url, biz(B.businessId), body);
      const withRandom = await call(A.agent, route.method, url, biz(randomUUID()), body);
      expect(withB).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
      expect(withB).toEqual(withRandom);
    }
  });

  test("B's staff member can't reach A either", async () => {
    const { agent } = await signInAgent(ctx.app, ctx.config, B.staffPhone, B.staffTemp);
    await agent.post('/api/auth/change-password').set(XHR).send({ currentPassword: B.staffTemp, newPassword: 'staff-b-pass-2026' });
    agent.setPassword('staff-b-pass-2026');
    await agent.post('/api/auth/accept-terms').set(XHR).send({ version: '1' });
    expect((await agent.get('/api/team').set(biz(A.businessId))).status).toBe(404);
    B.staffTemp = 'staff-b-pass-2026';
  });

  test("an invitation of B's can't be accepted or declined by A's people", async () => {
    for (const action of ['accept', 'decline']) {
      const res = await A.agent.post(`/api/auth/invitations/${B.invitedId}/${action}`).set(XHR);
      expect(res.status).toBe(404);
    }
    const stillPending = await db.getModels().Membership.findByPk(B.invitedId);
    expect(stillPending).toMatchObject({ isActive: false, removedAt: null });
  });
});

describe('the database itself (composite foreign keys)', () => {
  const now = () => new Date();

  // Tries an insert/update straight in MySQL and returns the error (or null).
  async function attempt(fn) {
    try { await fn(); return null; } catch (err) { return err; }
  }

  test('a ChangeLog row in A "changed by" B\'s owner is refused; A\'s owner and a system change (NULL) are accepted', async () => {
    const { ChangeLog } = db.getModels();
    const row = (changedBy) => ({
      id: randomUUID(), businessId: A.businessId, entity: 'test', entityId: randomUUID(), changedBy, changedAt: now(),
    });
    const refused = await attempt(() => ChangeLog.create(row(B.ownerId)));
    expect(refused?.original?.sqlMessage ?? String(refused)).toMatch(/foreign key constraint fails.*fk_changelog_member/i);
    expect(await attempt(() => ChangeLog.create(row(A.ownerId)))).toBeNull();
    expect(await attempt(() => ChangeLog.create(row(null)))).toBeNull(); // a system change
  });

  test("A's settings can't be marked as edited by B's owner; A's owner or a system change can", async () => {
    const { BusinessSettings } = db.getModels();
    const set = (updatedBy) => attempt(() => BusinessSettings.update({ updatedBy }, { where: { businessId: A.businessId } }));
    const refused = await set(B.ownerId);
    expect(refused?.original?.sqlMessage ?? String(refused)).toMatch(/foreign key constraint fails.*fk_settings_member/i);
    expect(await set(null)).toBeNull();
    expect(await set(A.ownerId)).toBeNull();
  });
});

describe('requests without a session', () => {
  test('are 401 before anything about a business is checked', async () => {
    const res = await request(ctx.app).get('/api/team').set(biz(B.businessId));
    expect(res.status).toBe(401);
  });
});
