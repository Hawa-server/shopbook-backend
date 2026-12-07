// The registry of sync operation types: every type a phone may push, with
// who may send it (roles), how its payload is checked (a Zod schema) and
// what it does (a handler run inside runOperation). `npm run check:api-docs`
// compares this list with the "#### `type`" headings in docs/api.md.
// Later tasks add theirs (correction.create in BE10, expense.create in BE11…).

const { settingsUpdate } = require('./settings');
const { productUpsert, sizeUpsert } = require('./products');
const { stockCreate, stockCountCreate } = require('./stock');
const { saleCreate } = require('./sales');
const { customerUpsert } = require('./customers');
const { repaymentCreate, debtWriteOffCreate, openingDebtCreate } = require('./debts');
const { reminderRecord } = require('./reminders');
const { correctionCreate } = require('./corrections');
const { expenseCategoryUpsert, expenseCreate } = require('./expenses');
const { dayCloseCreate } = require('./dayCloses');

const operations = Object.freeze({
  'settings.update': settingsUpdate,
  'product.upsert': productUpsert,
  'size.upsert': sizeUpsert,
  'stock.create': stockCreate,
  'stockCount.create': stockCountCreate,
  'customer.upsert': customerUpsert,
  'sale.create': saleCreate,
  'repayment.create': repaymentCreate,
  'debtWriteOff.create': debtWriteOffCreate,
  'openingDebt.create': openingDebtCreate,
  'reminder.record': reminderRecord,
  'correction.create': correctionCreate,
  'expenseCategory.upsert': expenseCategoryUpsert,
  'expense.create': expenseCreate,
  'dayClose.create': dayCloseCreate,
});

module.exports = { operations };
