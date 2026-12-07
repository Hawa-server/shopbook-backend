// expenseCategory.upsert and expense.create (BE11, Epic 6b).
//
// - expenseCategory.upsert: categories are EDITABLE records ("last change
//   received wins, with history", like products and customers). EVERY role
//   may ADD one (the app creates a starter category the first time it's used,
//   owner's decision 30 Nov 2026); only the owner and manager may EDIT one
//   (rename, hide). Same-name categories are a WARNING, never an error: two
//   phones may each create "Porters" offline.
// - expense.create: an expense is a PERMANENT record. Every role may record
//   one (an associate paying porters from their cash must be able to);
//   only the owner and manager may REVERSE one: a reversal is the same
//   operation with correctsExpenseId and a reason, cancelling the original
//   IN FULL (the server copies its amount, method, category and
//   description), once only (a unique key) and never of a reversal.
// - Never refused for what happened at the stall: a payment method switched
//   off since is saved and flagged methodDisabled; a hidden category is
//   still accepted (it may have been hidden while the phone was offline).
// - The business day: the optional spentOn date (AC9: from 7 days before the
//   day the phone recorded it, up to that day, and never after the server's
//   today), else the day of recordedAt, in the business's time zone. A
//   reversal counts on its own day. Stored as businessDate for BE12's figures.

const { randomUUID } = require('node:crypto');
const { Op } = require('sequelize');
const { z } = require('zod');
const locale = require('../../locale');
const { dateIn } = require('../../lib/time');
const { daysBetween } = require('../../services/reminderRule');
const { flagsFor } = require('../../services/saleView');
const { insertNew, clockSkew, markMoneyRecorded, closedWhenArrived } = require('./common');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SPENT_ON_DAYS_BACK = 7;
const id = () => z.string().trim().toLowerCase().regex(UUID, 'Must be an ID made with crypto.randomUUID().');
const tidy = (t) => t.normalize('NFC').trim().replace(/\s+/g, ' ');
const text = (max, empty) => z.string().transform(tidy).pipe(z.string().min(1, empty).max(max, `Use at most ${max} characters.`));
const invalid = (ctx, fields) => ctx.reject('VALIDATION_FAILED', 'Check the highlighted fields.', fields);

// ---- expenseCategory.upsert --------------------------------------------------

const categorySchema = z.object({
  categoryId: id(),
  baseVersion: z.number().int().min(1).nullable(),
  fields: z.object({
    name: text(60, 'Enter the category name.'),
    isActive: z.boolean(),
  }).partial().strict().refine((f) => Object.keys(f).length > 0, { message: 'Give at least one field.' }),
}).strict();

// Adds (anyone) or edits (owner and manager) one category.
async function categoryHandler(ctx, { categoryId, baseVersion, fields }) {
  const history = (before, after, conflict) => ctx.s.ChangeLog.create({
    id: randomUUID(), entity: 'expenseCategory', entityId: categoryId, changedBy: ctx.user.id, changedAt: ctx.now, before, after, conflict,
  }, { transaction: ctx.transaction });
  const warningsFor = async (nameNormalized) => {
    const same = await ctx.s.ExpenseCategory.findOne({ where: { nameNormalized, id: { [Op.ne]: categoryId } }, attributes: ['id'], transaction: ctx.transaction });
    return same ? [{ code: 'EXPENSE_CATEGORY_DUPLICATE', categoryId: same.id }] : [];
  };

  if (baseVersion === null) {
    if (!fields.name) invalid(ctx, { name: 'Enter the category name.' });
    const row = {
      id: categoryId, name: fields.name, nameNormalized: fields.name.toLowerCase(), isActive: fields.isActive ?? true,
      version: 1, createdBy: ctx.user.id, updatedBy: ctx.user.id,
    };
    await insertNew(ctx, 'ExpenseCategory', row);
    await history(null, { name: row.name, isActive: row.isActive, version: 1 }, false);
    ctx.stamp('ExpenseCategory', { id: categoryId });
    return { categoryId, version: 1, warnings: await warningsFor(row.nameNormalized) };
  }

  if (ctx.membership.role === 'associate') ctx.reject('FORBIDDEN', 'Only the owner or a manager can change a category.');
  const [category] = await ctx.lock('products', 'ExpenseCategory', { id: categoryId });
  if (!category) ctx.reject('NOT_FOUND', "This category doesn't exist.");
  const changes = { ...fields, ...(fields.name ? { nameNormalized: fields.name.toLowerCase() } : {}) };
  const version = category.version + 1;
  await ctx.s.ExpenseCategory.update({ ...changes, version, updatedBy: ctx.user.id }, { where: { id: categoryId }, transaction: ctx.transaction });
  const keys = Object.keys(fields);
  const pick = (row) => Object.fromEntries(keys.map((k) => [k, row[k]]));
  await history({ ...pick(category), version: category.version }, { ...pick({ ...category.get({ plain: true }), ...changes }), version }, baseVersion < category.version);
  ctx.stamp('ExpenseCategory', { id: categoryId });
  return { categoryId, version, warnings: fields.name ? await warningsFor(changes.nameNormalized) : [] };
}

// ---- expense.create ----------------------------------------------------------

const expenseSchema = z.object({
  expenseId: id(),
  locationId: id(),
  categoryId: id().nullable().optional(),
  description: text(200, 'Write what it was for.').nullable().optional(),
  amountMinor: z.number({ error: 'Enter an amount.' }).int('Use whole minor units.').min(1, 'The amount must be more than zero.').max(1e15).optional(),
  method: z.string().trim().min(1).max(30).optional(),
  spentOn: z.iso.date({ error: 'Give a date (YYYY-MM-DD).' }).nullable().optional(),
  correctsExpenseId: id().optional(),
  correctionReason: text(200, 'Write why it is being reversed.').optional(),
  recordedAt: z.iso.datetime({ error: 'Give the time it was recorded (UTC ISO 8601).' }),
}).strict();

// A new expense, or a reversal of one.
async function expenseHandler(ctx, p) {
  const at = new Date(p.recordedAt);
  const tz = ctx.business.timezone;
  const flags = { methodDisabled: false, afterDayClose: false, clockSkew: clockSkew(ctx, at) };
  const location = await ctx.s.Location.findOne({ where: { id: p.locationId }, transaction: ctx.transaction });
  if (!location) ctx.reject('NOT_FOUND', "This shop doesn't exist.", { locationId: 'Unknown shop.' });
  const settings = await ctx.s.BusinessSettings.findOne({ where: {}, transaction: ctx.transaction });
  let row;

  if (p.correctsExpenseId) {
    // ---- A reversal (owner and manager): the original, locked, in full.
    if (ctx.membership.role === 'associate') ctx.reject('FORBIDDEN', 'Only the owner or a manager can reverse an expense.');
    const sent = ['categoryId', 'description', 'amountMinor', 'method', 'spentOn'].filter((k) => p[k] !== undefined);
    if (sent.length > 0) invalid(ctx, Object.fromEntries(sent.map((k) => [k, 'A reversal copies this from the original: leave it out.'])));
    if (!p.correctionReason) invalid(ctx, { correctionReason: 'Write why it is being reversed.' });
    const [original] = await ctx.lock('reversal', 'Expense', { id: p.correctsExpenseId });
    if (!original) ctx.reject('NOT_FOUND', "The expense to reverse doesn't exist.", { correctsExpenseId: 'Unknown expense.' });
    if (original.correctsExpenseId) ctx.reject('CANNOT_REVERSE_A_REVERSAL', "A reversal can't be reversed: record the original again instead.");
    if ((await ctx.lock('reversal', 'Expense', { correctsExpenseId: original.id })).length > 0) ctx.reject('ALREADY_REVERSED', 'This expense has already been reversed.');
    row = {
      categoryId: original.categoryId, description: original.description, amountMinor: Number(original.amountMinor), method: original.method,
      spentOn: null, businessDate: dateIn(tz, at.getTime()), correctsExpenseId: original.id, correctionReason: p.correctionReason,
    };
  } else {
    // ---- A new expense (every role).
    if (p.correctionReason) invalid(ctx, { correctionReason: 'Only a reversal has a reason.' });
    if (p.amountMinor === undefined) invalid(ctx, { amountMinor: 'Enter an amount.' });
    if (!p.method) invalid(ctx, { method: 'Choose how it was paid.' });
    if (!p.categoryId && !p.description) invalid(ctx, { description: 'Choose a category or write what it was for.' });
    const { minorUnits } = locale.currency(ctx.business.currency);
    if (p.amountMinor > 1_000_000 * 10 ** minorUnits) invalid(ctx, { amountMinor: 'The amount is too high (at most 1,000,000).' });
    if (!Object.hasOwn(locale.PAYMENT_METHODS, p.method)) ctx.reject('PAYMENT_METHOD_UNKNOWN', 'Unknown payment method.', { method: 'Unknown payment method.' });
    if (!settings.paymentMethods.includes(p.method)) flags.methodDisabled = true;
    if (p.categoryId) {
      // A hidden category is still accepted (it may have been hidden while the phone was offline).
      const category = await ctx.s.ExpenseCategory.findOne({ where: { id: p.categoryId }, attributes: ['id'], transaction: ctx.transaction });
      if (!category) ctx.reject('NOT_FOUND', "This category doesn't exist.", { categoryId: 'Unknown category.' });
    }
    // The business day: spentOn (AC9), within the 7 days up to the day the
    // phone recorded it, and never after the server's own today.
    const recordedDay = dateIn(tz, at.getTime());
    let businessDate = recordedDay;
    if (p.spentOn) {
      const back = daysBetween(p.spentOn, recordedDay);
      if (back < 0 || back > SPENT_ON_DAYS_BACK || p.spentOn > dateIn(tz, ctx.now.getTime())) {
        invalid(ctx, { spentOn: 'Choose today or a day up to 7 days back, never in the future.' });
      }
      businessDate = p.spentOn;
    }
    row = {
      categoryId: p.categoryId ?? null, description: p.description ?? null, amountMinor: p.amountMinor, method: p.method,
      spentOn: p.spentOn ?? null, businessDate, correctsExpenseId: null, correctionReason: null,
    };
  }

  flags.afterDayClose = await closedWhenArrived(ctx, row.businessDate, p.locationId); // BE12: its day was already closed
  try {
    await ctx.s.Expense.create({
      id: p.expenseId, locationId: p.locationId, deviceId: ctx.device.id, ...row, flags,
      recordedBy: ctx.user.id, recordedAt: at, receivedAt: ctx.now,
    }, { transaction: ctx.transaction });
  } catch (err) {
    if (err.name === 'SequelizeUniqueConstraintError') {
      if (/reversal/.test(err.parent?.sqlMessage ?? '')) ctx.reject('ALREADY_REVERSED', 'This expense has already been reversed.');
      ctx.reject('ID_TAKEN', 'This ID is already used. Make a new one.');
    }
    throw err;
  }
  ctx.stamp('Expense', { id: p.expenseId });
  await markMoneyRecorded(ctx);
  return { expenseId: p.expenseId, businessDate: row.businessDate, flags: flagsFor(ctx.membership.role, flags) };
}

module.exports = {
  expenseCategoryUpsert: { roles: ['owner', 'manager', 'associate'], schema: categorySchema, handler: categoryHandler },
  expenseCreate: { roles: ['owner', 'manager', 'associate'], schema: expenseSchema, handler: expenseHandler },
};
