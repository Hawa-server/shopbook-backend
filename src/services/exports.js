// "Download my records" (BE15, Epic 0 AC38, Decision F-22): the owner's
// CSV files. Each kind is an async generator of ready-made CSV lines, so the
// route can stream a big shop's file to the phone without holding it all in
// memory (the free server is small). Rows are read a page at a time.
//
// Amounts are plain numbers in the business's currency with the currency in
// the column heading ("Amount (GH₵)" = 120.00), so Excel can add them up
// (owner's decision, 1 Dec 2026). Times and dates are the business's own
// time zone. Cost columns are included: only the owner can download.
// What a person typed (names, notes) goes through csv.text (formula guard);
// what the server worked out through csv.number.

const { Op } = require('sequelize');
const locale = require('../locale');
const csv = require('../lib/csv');
const { dateIn, timeIn, startOfDay } = require('../lib/time');
const stock = require('./stock');

const PAGE = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

// The next business date after `date` (YYYY-MM-DD).
function nextDate(date) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
}

// Reads `model` page by page in (recordedAt, id) order within `where`.
async function* pages(model, where, options = {}) {
  let after = null;
  for (;;) {
    const keyset = after ? { [Op.or]: [{ recordedAt: { [Op.gt]: after.recordedAt } }, { recordedAt: after.recordedAt, id: { [Op.gt]: after.id } }] } : {};
    const rows = await model.findAll({ ...options, where: { ...where, ...keyset }, order: [['recordedAt', 'ASC'], ['id', 'ASC']], limit: PAGE });
    if (rows.length === 0) return;
    yield rows;
    if (rows.length < PAGE) return;
    after = rows[rows.length - 1];
  }
}

// Everything the files need to write names and money for this business.
async function contextFor(s, business) {
  const cur = locale.currency(business.currency);
  const members = await s.Membership.findAll({ include: ['user'] });
  const names = new Map(members.filter((m) => m.user).map((m) => [m.userId, m.user.name]));
  const country = locale.country(business.country);
  const methodName = (code) => country?.paymentMethodNames?.[code] ?? locale.PAYMENT_METHODS[code]?.name ?? code;
  const settings = await s.BusinessSettings.findOne();
  return {
    tz: business.timezone,
    money: (minor) => csv.number(csv.money(minor === null || minor === undefined ? null : Number(minor), cur.minorUnits)),
    heading: (label) => `${label} (${cur.symbol})`,
    person: (userId) => names.get(userId) ?? '',
    methodName,
    methods: settings.paymentMethods,
  };
}

// Customer names for a set of IDs (one query per page).
async function customerNames(s, ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (wanted.length === 0) return new Map();
  const rows = await s.Customer.findAll({ where: { id: wanted }, attributes: ['id', 'name'] });
  return new Map(rows.map((c) => [c.id, c.name]));
}

// products.csv: one line per size (or per product without sizes), with the
// price it really sells at, the cost and the stock on hand (all shops).
async function* products(s, ctx) {
  yield csv.line(['Product', 'Type', 'Unit', 'Size', ctx.heading('Retail price'), ctx.heading('Wholesale price'), ctx.heading('Cost price'),
    'Stock', 'Low-stock level', 'Hidden', 'Size removed'].map(csv.text));
  const list = await s.Product.findAll({ order: [['name', 'ASC'], ['id', 'ASC']] });
  for (const p of list) {
    const sizes = await s.ProductSize.findAll({ where: { productId: p.id }, order: [['sortOrder', 'ASC'], ['id', 'ASC']] });
    const unit = p.unit === 'custom' ? p.unitLabel : p.unit;
    const rows = sizes.length ? sizes : [null];
    for (const size of rows) {
      const units = await stock.stockOfSize(s, null, { productId: p.id, sizeId: size ? size.id : null });
      const retail = size?.retailMinor ?? p.retailMinor;
      const wholesale = size?.wholesaleMinor ?? p.wholesaleMinor;
      const cost = size?.costMinor ?? p.costMinor;
      yield csv.line([
        csv.text(p.name), csv.text(p.type), csv.text(unit), csv.text(size ? size.label : ''),
        ctx.money(retail), ctx.money(wholesale), ctx.money(cost),
        csv.number(csv.quantity(units, p.unitScale)),
        csv.number(p.lowStockLevelUnits === null || p.lowStockLevelUnits === undefined ? null : csv.quantity(p.lowStockLevelUnits, p.unitScale)),
        csv.text(p.isHidden ? 'Yes' : 'No'), csv.text(size ? (size.isActive ? 'No' : 'Yes') : ''),
      ]);
    }
  }
}

// customers.csv: every customer with what they owe (below zero = in credit).
async function* customers(s, ctx) {
  yield csv.line(['Name', 'Phone', 'Language', ctx.heading('Balance'), ctx.heading('Credit limit'), 'Owed since', 'Hidden'].map(csv.text));
  let after = null;
  for (;;) {
    const where = after ? { [Op.or]: [{ name: { [Op.gt]: after.name } }, { name: after.name, id: { [Op.gt]: after.id } }] } : {};
    const rows = await s.Customer.findAll({ where, order: [['name', 'ASC'], ['id', 'ASC']], limit: PAGE });
    for (const c of rows) {
      yield csv.line([
        csv.text(c.name), csv.text(c.phone), csv.text(c.language), ctx.money(c.balanceMinor), ctx.money(c.creditLimitMinor),
        csv.text(c.oldestUnpaidAt ? dateIn(ctx.tz, new Date(c.oldestUnpaidAt).getTime()) : ''), csv.text(c.isHidden ? 'Yes' : 'No'),
      ]);
    }
    if (rows.length < PAGE) return;
    after = rows[rows.length - 1];
  }
}

// sales.csv: one line per item. The sale's own figures (total, paid by each
// method, on credit) are on its FIRST line only, so adding up a column never
// counts a sale twice.
async function* sales(s, ctx, { from, to }) {
  yield csv.line(['Date', 'Time', 'Receipt', 'Recorded by', 'Customer', 'Price type', 'Product', 'Size', 'Quantity', 'Unit',
    ctx.heading('Set price'), ctx.heading('Agreed price'), ctx.heading('Line total'), ctx.heading('Cost per unit'), 'Price note',
    ctx.heading('Sale total'), ...ctx.methods.map((m) => ctx.heading(`Paid by ${ctx.methodName(m)}`)), ctx.heading('Paid other ways'), ctx.heading('On credit')].map(csv.text));
  const where = { recordedAt: { [Op.gte]: startOfDay(from, ctx.tz), [Op.lt]: startOfDay(nextDate(to), ctx.tz) } };
  for await (const rows of pages(s.Sale, where, { include: ['items', 'payments'] })) {
    const names = await customerNames(s, rows.map((r) => r.customerId));
    for (const sale of rows) {
      const ms = new Date(sale.recordedAt).getTime();
      const paid = (m) => sale.payments.filter((p) => p.method === m).reduce((t, p) => t + Number(p.amountMinor), 0);
      const other = sale.payments.filter((p) => !ctx.methods.includes(p.method)).reduce((t, p) => t + Number(p.amountMinor), 0);
      const items = [...sale.items].sort((a, b) => (a.id < b.id ? -1 : 1));
      for (const [i, item] of items.entries()) {
        const first = i === 0;
        yield csv.line([
          csv.text(dateIn(ctx.tz, ms)), csv.text(timeIn(ctx.tz, ms)), csv.text(sale.receiptNumber), csv.text(ctx.person(sale.recordedBy)),
          csv.text(names.get(sale.customerId) ?? ''), csv.text(sale.priceType), csv.text(item.productName), csv.text(item.sizeLabel ?? ''),
          csv.number(csv.quantity(item.quantityUnits, item.unitScale)), csv.text(item.unit === 'custom' ? item.unitLabel : item.unit),
          ctx.money(item.setPriceMinor), ctx.money(item.agreedPriceMinor), ctx.money(item.lineTotalMinor), ctx.money(item.unitCostMinor),
          csv.text(item.priceNote ?? ''),
          first ? ctx.money(sale.subtotalMinor) : '', ...ctx.methods.map((m) => (first ? ctx.money(paid(m)) : '')),
          first ? ctx.money(other) : '', first ? ctx.money(sale.creditMinor) : '',
        ]);
      }
    }
  }
}

// repayments.csv: one line each; a reversal is its own line with a NEGATIVE
// amount, so the column adds up to what was really received.
async function* repayments(s, ctx, { from, to }) {
  yield csv.line(['Date', 'Time', 'Receipt', 'Customer', ctx.heading('Amount'), 'Method', 'Note', 'Recorded by', 'Reverses receipt', 'Reason'].map(csv.text));
  const where = { recordedAt: { [Op.gte]: startOfDay(from, ctx.tz), [Op.lt]: startOfDay(nextDate(to), ctx.tz) } };
  for await (const rows of pages(s.Repayment, where)) {
    const names = await customerNames(s, rows.map((r) => r.customerId));
    const originalIds = rows.map((r) => r.correctsRepaymentId).filter(Boolean);
    const originals = originalIds.length ? new Map((await s.Repayment.findAll({ where: { id: originalIds }, attributes: ['id', 'receiptNumber'] })).map((o) => [o.id, o.receiptNumber])) : new Map();
    for (const r of rows) {
      const ms = new Date(r.recordedAt).getTime();
      const amount = r.correctsRepaymentId ? -Number(r.amountMinor) : Number(r.amountMinor);
      yield csv.line([
        csv.text(dateIn(ctx.tz, ms)), csv.text(timeIn(ctx.tz, ms)), csv.text(r.receiptNumber), csv.text(names.get(r.customerId) ?? ''),
        ctx.money(amount), csv.text(ctx.methodName(r.method)), csv.text(r.note ?? ''), csv.text(ctx.person(r.recordedBy)),
        csv.text(r.correctsRepaymentId ? originals.get(r.correctsRepaymentId) ?? '' : ''), csv.text(r.correctionReason ?? ''),
      ]);
    }
  }
}

// expenses.csv: by the day each expense counts on (businessDate); a reversal
// is its own line with a NEGATIVE amount.
async function* expenses(s, ctx, { from, to }) {
  yield csv.line(['Day', 'Recorded', 'Category', 'Description', ctx.heading('Amount'), 'Method', 'Recorded by', 'Reversal of (day)', 'Reason'].map(csv.text));
  const categories = new Map((await s.ExpenseCategory.findAll({ attributes: ['id', 'name'] })).map((c) => [c.id, c.name]));
  const where = { businessDate: { [Op.gte]: from, [Op.lte]: to } };
  for await (const rows of pages(s.Expense, where)) {
    const originalIds = rows.map((r) => r.correctsExpenseId).filter(Boolean);
    const originals = originalIds.length ? new Map((await s.Expense.findAll({ where: { id: originalIds }, attributes: ['id', 'businessDate'] })).map((o) => [o.id, o.businessDate])) : new Map();
    for (const e of rows) {
      const ms = new Date(e.recordedAt).getTime();
      const amount = e.correctsExpenseId ? -Number(e.amountMinor) : Number(e.amountMinor);
      yield csv.line([
        csv.text(e.businessDate), csv.text(`${dateIn(ctx.tz, ms)} ${timeIn(ctx.tz, ms)}`), csv.text(categories.get(e.categoryId) ?? ''),
        csv.text(e.description ?? ''), ctx.money(amount), csv.text(ctx.methodName(e.method)), csv.text(ctx.person(e.recordedBy)),
        csv.text(e.correctsExpenseId ? originals.get(e.correctsExpenseId) ?? '' : ''), csv.text(e.correctionReason ?? ''),
      ]);
    }
  }
}

const KINDS = { products, customers, sales, repayments, expenses };
const DATED = new Set(['sales', 'repayments', 'expenses']);

module.exports = { KINDS, DATED, contextFor, nextDate };
