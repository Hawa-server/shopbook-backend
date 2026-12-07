// BE15: "Download my records" (Epic 0 AC38), the owner's CSV files, on the
// test database. Covers: owner only (managers and associates 403), each
// file's exact lines from known records (amounts as plain numbers with the
// currency in the heading, half yards as 2.5, a reversal as a negative
// amount, a sale's totals on its first line only), the byte-order mark and
// download headers, the formula guard (a name typed as =SUM(A1) stays text),
// and the date checks.

const { randomUUID } = require('node:crypto');
const db = require('../../src/db');
const { resetDatabase, dbApp, createClock, signUpOwner, signInAgent, signupBody } = require('../helpers/dbApp');

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const biz = (businessId) => ({ ...XHR, 'X-Business': businessId });
const T0 = Date.UTC(2026, 11, 1, 9, 30, 0); // 1 Dec 2026, 09:30 in Accra
const at = (minutes = 0) => new Date(T0 + minutes * 60000).toISOString();

let ctx;
let shop;
beforeAll(async () => {
  await resetDatabase();
  ctx = dbApp({ clock: createClock(T0) });
  const { agent, res } = await signUpOwner(ctx.app, ctx.config, signupBody({ name: 'Ama Owner', businessName: 'Export Shop' }));
  const businessId = res.body.businesses[0].id;
  const device = await agent.registerIn(businessId);
  const owner = { phone: agent, businessId, deviceId: device.deviceId, code: device.deviceCode, next: 1 };
  const locationId = (await db.getModels().Location.findOne({ where: { businessId } })).id;
  shop = { owner, businessId, locationId, manager: await staff(owner, 'manager'), associate: await staff(owner, 'associate') };
  await records();
}, 180000);
afterAll(() => db.closeDatabase());

async function staff(o, role) {
  const phoneNumber = signupBody().phone;
  const added = await o.phone.post('/api/team').set(biz(o.businessId)).send({ name: `A ${role}`, phone: phoneNumber, role });
  const { agent } = await signInAgent(ctx.app, ctx.config, phoneNumber, added.body.temporaryPassword);
  await agent.post('/api/auth/change-password').set(XHR).send({ currentPassword: added.body.temporaryPassword, newPassword: `${role}-pass-2026` });
  agent.setPassword(`${role}-pass-2026`);
  await agent.post('/api/auth/accept-terms').set(XHR).send({ version: '1' });
  const device = await agent.registerIn(o.businessId);
  return { phone: agent, businessId: o.businessId, deviceId: device.deviceId };
}

function push(who, ops) { return who.phone.post('/api/sync/push').set(biz(who.businessId)).send({ deviceId: who.deviceId, operations: ops }); }
function op(type, payload) { return { opId: randomUUID(), type, recordedOnline: false, payload }; }
const receipt = (who) => `${who.code}-${String(who.next++).padStart(4, '0')}`;
const download = (who, kind, query = '') => who.phone.get(`/api/export/${kind}.csv${query}`).set(biz(who.businessId));
const linesOf = (text) => text.replace(/^﻿/, '').split('\r\n').filter(Boolean);

const ids = {};
// A shoe with sizes (size 42 dearer), a fabric by the yard, a customer named
// like a formula, a sale paid in cash and MoMo, a credit sale, a repayment
// and its reversal, an expense and its reversal.
async function records() {
  const o = shop.owner;
  Object.assign(ids, { shoe: randomUUID(), s41: randomUUID(), s42: randomUUID(), cloth: randomUUID(), cust: randomUUID(), sale1: randomUUID(), sale2: randomUUID(), rep: randomUUID(), exp: randomUUID(), cat: randomUUID() });
  const res = await push(o, [
    op('product.upsert', { productId: ids.shoe, baseVersion: null, fields: { name: 'Black sandal', type: 'shoes', unit: 'pair', retailMinor: 12000, wholesaleMinor: 10000, costMinor: 8000 } }),
    op('size.upsert', { sizeId: ids.s41, productId: ids.shoe, baseVersion: null, fields: { label: '41', sortOrder: 0 } }),
    op('size.upsert', { sizeId: ids.s42, productId: ids.shoe, baseVersion: null, fields: { label: '42', sortOrder: 1, retailMinor: 14000 } }),
    op('product.upsert', { productId: ids.cloth, baseVersion: null, fields: { name: 'Kente, gold', type: 'fabric', unit: 'yard', retailMinor: 1200, costMinor: 700 } }),
    op('stock.create', { movementId: randomUUID(), type: 'opening', locationId: shop.locationId, productId: ids.shoe, sizeId: ids.s41, quantityUnits: 5, recordedAt: at(-60) }),
    op('stock.create', { movementId: randomUUID(), type: 'opening', locationId: shop.locationId, productId: ids.shoe, sizeId: ids.s42, quantityUnits: 3, recordedAt: at(-60) }),
    op('stock.create', { movementId: randomUUID(), type: 'opening', locationId: shop.locationId, productId: ids.cloth, sizeId: null, quantityUnits: 20, recordedAt: at(-60) }),
    op('customer.upsert', { customerId: ids.cust, baseVersion: null, fields: { name: '=SUM(A1)', phone: '024 555 1234' } }),
    op('sale.create', {
      saleId: ids.sale1, receiptNumber: receipt(o), locationId: shop.locationId, customerId: null, priceType: 'retail',
      items: [
        { itemId: 'a0000000-0000-4000-8000-000000000001', productId: ids.shoe, sizeId: ids.s42, quantityUnits: 1, productVersion: 1, sizeVersion: 1, setPriceMinor: 14000, agreedPriceMinor: 13000, lineTotalMinor: 13000, priceNote: 'Bargained, "regular"' },
        { itemId: 'a0000000-0000-4000-8000-000000000002', productId: ids.cloth, sizeId: null, quantityUnits: 5, productVersion: 1, setPriceMinor: 1200, agreedPriceMinor: 1200, lineTotalMinor: 3000 },
      ],
      payments: [{ paymentId: randomUUID(), method: 'cash', amountMinor: 10000 }, { paymentId: randomUUID(), method: 'mobile_money', amountMinor: 6000 }],
      subtotalMinor: 16000, paidMinor: 16000, creditMinor: 0, recordedAt: at(0),
    }),
    op('sale.create', {
      saleId: ids.sale2, receiptNumber: receipt(o), locationId: shop.locationId, customerId: ids.cust, priceType: 'retail',
      items: [{ itemId: 'b0000000-0000-4000-8000-000000000001', productId: ids.shoe, sizeId: ids.s41, quantityUnits: 2, productVersion: 1, sizeVersion: 1, setPriceMinor: 12000, agreedPriceMinor: 12000, lineTotalMinor: 24000 }],
      payments: [], subtotalMinor: 24000, paidMinor: 0, creditMinor: 24000, recordedAt: at(30),
    }),
    op('repayment.create', { repaymentId: ids.rep, receiptNumber: receipt(o), customerId: ids.cust, amountMinor: 5000, method: 'mobile_money', note: '+ref 88', recordedAt: at(60) }),
    op('repayment.create', { repaymentId: randomUUID(), receiptNumber: receipt(o), customerId: ids.cust, correctsRepaymentId: ids.rep, correctionReason: 'Typed twice', recordedAt: at(61) }),
    op('expenseCategory.upsert', { categoryId: ids.cat, baseVersion: null, fields: { name: 'Porters' } }),
    op('expense.create', { expenseId: ids.exp, locationId: shop.locationId, categoryId: ids.cat, description: 'Two porters', amountMinor: 2000, method: 'cash', recordedAt: at(90) }),
    op('expense.create', { expenseId: randomUUID(), locationId: shop.locationId, correctsExpenseId: ids.exp, correctionReason: 'Wrong amount', recordedAt: at(91) }),
  ]);
  for (const r of res.body.results) expect(r).toMatchObject({ status: 'saved' });
}

describe('who may download', () => {
  test.each(['products', 'customers'])('%s: a manager and an associate get FORBIDDEN', async (kind) => {
    for (const who of [shop.manager, shop.associate]) expect((await who.phone.get(`/api/export/${kind}.csv`).set(biz(shop.businessId))).body.error.code).toBe('FORBIDDEN');
  });
  test('an unknown kind is NOT_FOUND', async () => {
    expect((await shop.owner.phone.get('/api/export/secrets.csv').set(biz(shop.businessId))).status).toBe(404);
  });
});

describe('the files', () => {
  test('a download: byte-order mark, CSV type, file name, no caching', async () => {
    const res = await download(shop.owner, 'sales', '?from=2026-12-01&to=2026-12-01');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="sales-2026-12-01-to-2026-12-01.csv"');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text.startsWith('\uFEFF')).toBe(true);
  });

  test('products: one line per size, the price each sells at, cost, stock (half yards as 2.5)', async () => {
    expect(linesOf((await download(shop.owner, 'products')).text)).toEqual([
      'Product,Type,Unit,Size,Retail price (GH₵),Wholesale price (GH₵),Cost price (GH₵),Stock,Low-stock level,Hidden,Size removed',
      'Black sandal,shoes,pair,41,120.00,100.00,80.00,3,,No,No',
      'Black sandal,shoes,pair,42,140.00,100.00,80.00,2,,No,No',
      '"Kente, gold",fabric,yard,,12.00,,7.00,7.5,,No,',
    ]);
  });

  test('customers: a name typed as a formula stays text; the balance is a number', async () => {
    expect(linesOf((await download(shop.owner, 'customers')).text)).toEqual([
      'Name,Phone,Language,Balance (GH₵),Credit limit (GH₵),Owed since,Hidden',
      "'=SUM(A1),'+233245551234,en,240.00,,2026-12-01,No",
    ]);
  });

  test("sales: one line per item; a sale's totals and payments only on its first line", async () => {
    expect(linesOf((await download(shop.owner, 'sales', '?from=2026-12-01&to=2026-12-01')).text)).toEqual([
      'Date,Time,Receipt,Recorded by,Customer,Price type,Product,Size,Quantity,Unit,Set price (GH₵),Agreed price (GH₵),Line total (GH₵),Cost per unit (GH₵),Price note,Sale total (GH₵),Paid by Cash (GH₵),Paid by MoMo (GH₵),Paid other ways (GH₵),On credit (GH₵)',
      `2026-12-01,09:30,${shop.owner.code}-0001,Ama Owner,,retail,Black sandal,42,1,pair,140.00,130.00,130.00,80.00,"Bargained, ""regular""",160.00,100.00,60.00,0.00,0.00`,
      `2026-12-01,09:30,${shop.owner.code}-0001,Ama Owner,,retail,"Kente, gold",,2.5,yard,12.00,12.00,30.00,7.00,,,,,,`,
      `2026-12-01,10:00,${shop.owner.code}-0002,Ama Owner,'=SUM(A1),retail,Black sandal,41,2,pair,120.00,120.00,240.00,80.00,,240.00,0.00,0.00,0.00,240.00`,
    ]);
  });

  test('repayments: the reversal is its own line with a negative amount (the column adds up to what was received)', async () => {
    expect(linesOf((await download(shop.owner, 'repayments', '?from=2026-12-01&to=2026-12-01')).text)).toEqual([
      'Date,Time,Receipt,Customer,Amount (GH₵),Method,Note,Recorded by,Reverses receipt,Reason',
      `2026-12-01,10:30,${shop.owner.code}-0003,'=SUM(A1),50.00,MoMo,'+ref 88,Ama Owner,,`,
      `2026-12-01,10:31,${shop.owner.code}-0004,'=SUM(A1),-50.00,MoMo,,Ama Owner,${shop.owner.code}-0003,Typed twice`,
    ]);
  });

  test('expenses: by the day they count on, the reversal negative', async () => {
    expect(linesOf((await download(shop.owner, 'expenses', '?from=2026-12-01&to=2026-12-01')).text)).toEqual([
      'Day,Recorded,Category,Description,Amount (GH₵),Method,Recorded by,Reversal of (day),Reason',
      '2026-12-01,2026-12-01 11:00,Porters,Two porters,20.00,Cash,Ama Owner,,',
      '2026-12-01,2026-12-01 11:01,Porters,Two porters,-20.00,Cash,Ama Owner,2026-12-01,Wrong amount',
    ]);
  });

  test('a day with nothing has only the heading', async () => {
    expect(linesOf((await download(shop.owner, 'sales', '?from=2026-01-01&to=2026-01-31')).text)).toHaveLength(1);
  });
});

describe('dates for the dated files', () => {
  test.each([
    ['no dates', '', 'from'],
    ['a date that does not exist', '?from=2026-02-30&to=2026-03-01', 'from'],
    ['the last day before the first', '?from=2026-12-02&to=2026-12-01', 'to'],
    ['more than 366 days', '?from=2025-01-01&to=2026-01-02', 'to'],
  ])('refused: %s', async (_label, query, field) => {
    const res = await shop.owner.phone.get(`/api/export/sales.csv${query}`).set(biz(shop.businessId));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'VALIDATION_FAILED', fields: { [field]: expect.any(String) } });
  });

  test('exactly 366 days is allowed', async () => {
    expect((await download(shop.owner, 'expenses', '?from=2025-12-01&to=2026-12-01')).status).toBe(200);
  });
});

describe('formula injection (CSV)', () => {
  test('a customer named =HYPERLINK(...) and an expense note starting with + come out as text, never as formulas', async () => {
    const name = '=HYPERLINK("http://evil.example","Click")';
    const res = await push(shop.owner, [
      op('customer.upsert', { customerId: randomUUID(), baseVersion: null, fields: { name } }),
      op('expense.create', { expenseId: randomUUID(), locationId: shop.locationId, description: '+1 porter, paid twice', amountMinor: 300, method: 'cash', recordedAt: at(120) }),
    ]);
    for (const r of res.body.results) expect(r.status).toBe('saved');
    // A leading ' makes Excel show the cell as text; the quotes inside are doubled (CSV quoting).
    expect(linesOf((await download(shop.owner, 'customers')).text)).toContain(`"'=HYPERLINK(""http://evil.example"",""Click"")",,en,0.00,,,No`);
    const expenses = linesOf((await download(shop.owner, 'expenses', '?from=2026-12-01&to=2026-12-01')).text);
    expect(expenses).toContain('2026-12-01,2026-12-01 11:30,,"\'+1 porter, paid twice",3.00,Cash,Ama Owner,,');
    // Amounts the server worked out are never prefixed: a reversal stays a negative number.
    expect(expenses.some((l) => l.includes(',-20.00,'))).toBe(true);
  });
});
