// dayClose.create (BE12, Epic 6 AC7–AC10): the owner or a manager closes a
// shop's business day: what they COUNTED for each payment method, what the
// phone EXPECTED at that moment (worked out with the day rule from what it
// held, like a stock count's baseline), and the optional "Change I started
// with" (cash only). A PERMANENT record: never changed or deleted.
//
// - One close in effect per shop and day: the LATEST. closeNumber is given
//   here, under a lock on the shop's Location row, so two closes of the same
//   day can't both become number 1 (owner's decision, 30 Nov 2026).
// - "Close again" (AC9): the phone names the close it replaces
//   (replacesDayCloseId, the one it saw in effect) and a reason.
// - Two closes at once (AC10): both are kept. If the phone didn't know about
//   the close now in effect (it named none, or an older one), its close
//   still becomes the next one and is flagged closedTwice: no count is lost.
//   replacesDayCloseId always stores the close it really replaced.
// - A difference between counted and expected needs a reason (AC7);
//   "other" needs a typed note.
// - Days: today or up to 7 days before the day the phone recorded it, and
//   never after the server's own today (AC8).

const { randomUUID } = require('node:crypto');
const { z } = require('zod');
const locale = require('../../locale');
const { dateIn } = require('../../lib/time');
const { daysBetween } = require('../../services/reminderRule');
const { flagsFor } = require('../../services/saleView');
const { insertNew, clockSkew } = require('./common');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAYS_BACK = 7;
const MAX_MINOR = 1e15;
const REASONS = ['wrong_change', 'expense_not_recorded', 'counted_wrong', 'unknown', 'other'];
const id = () => z.string().trim().toLowerCase().regex(UUID, 'Must be an ID made with crypto.randomUUID().');
const tidy = (t) => t.normalize('NFC').trim().replace(/\s+/g, ' ');
const text = (max, empty) => z.string().transform(tidy).pipe(z.string().min(1, empty).max(max, `Use at most ${max} characters.`));
const whole = () => z.number().int('Use whole minor units.');

const schema = z.object({
  dayCloseId: id(),
  locationId: id(),
  businessDate: z.iso.date({ error: 'Give the day being closed (YYYY-MM-DD).' }),
  startingCashMinor: whole().min(0).max(MAX_MINOR).nullable().optional(),
  lines: z.array(z.object({
    method: z.string().trim().min(1).max(30),
    expectedMinor: whole().min(-MAX_MINOR).max(MAX_MINOR),
    countedMinor: whole().min(0, "The amount counted can't be below zero.").max(MAX_MINOR),
    differenceReason: z.enum(REASONS).nullable().optional(),
    differenceNote: text(200, 'Write what happened.').nullable().optional(),
  }).strict()).min(1, 'Count at least one payment method.').max(10),
  notes: text(200, 'Write a note or leave it out.').nullable().optional(),
  replacesDayCloseId: id().nullable().optional(),
  replaceReason: text(200, 'Write why the day is being closed again.').nullable().optional(),
  recordedAt: z.iso.datetime({ error: 'Give the time it was recorded (UTC ISO 8601).' }),
}).strict();

const invalid = (ctx, fields) => ctx.reject('VALIDATION_FAILED', 'Check the highlighted fields.', fields);

// Checks the counted lines: known methods, each once, a reason exactly when
// the count differs from what the phone expected ("other" with a note).
function checkLines(ctx, p) {
  const seen = new Set();
  for (const [i, line] of p.lines.entries()) {
    if (!Object.hasOwn(locale.PAYMENT_METHODS, line.method)) ctx.reject('PAYMENT_METHOD_UNKNOWN', 'Unknown payment method.', { [`lines.${i}.method`]: 'Unknown payment method.' });
    if (seen.has(line.method)) invalid(ctx, { [`lines.${i}.method`]: 'Each payment method once.' });
    seen.add(line.method);
    const differs = line.countedMinor !== line.expectedMinor;
    if (differs && !line.differenceReason) invalid(ctx, { [`lines.${i}.differenceReason`]: 'Choose why the amount is different.' });
    if (!differs && line.differenceReason) invalid(ctx, { [`lines.${i}.differenceReason`]: 'No reason is needed when the count matches.' });
    if (line.differenceReason === 'other' && !line.differenceNote) invalid(ctx, { [`lines.${i}.differenceNote`]: 'Write what happened.' });
    if (!line.differenceReason && line.differenceNote) invalid(ctx, { [`lines.${i}.differenceNote`]: 'A note goes with a reason.' });
  }
  const hasStart = p.startingCashMinor !== null && p.startingCashMinor !== undefined;
  if (hasStart && !seen.has('cash')) invalid(ctx, { startingCashMinor: 'The change you started with is cash: count the cash too.' });
}

// Closes one shop's business day (owner, manager).
async function handler(ctx, p) {
  const at = new Date(p.recordedAt);
  const tz = ctx.business.timezone;

  // The day: from 7 days before the phone's own day up to it, never after the server's today.
  const back = daysBetween(p.businessDate, dateIn(tz, at.getTime()));
  if (back < 0 || back > DAYS_BACK || p.businessDate > dateIn(tz, ctx.now.getTime())) {
    invalid(ctx, { businessDate: 'Close today or a day up to 7 days back, never a day in the future.' });
  }
  const replacing = Boolean(p.replacesDayCloseId);
  if (replacing !== Boolean(p.replaceReason)) {
    invalid(ctx, replacing ? { replaceReason: 'Write why the day is being closed again.' } : { replaceReason: 'Only closing again has a reason.' });
  }
  checkLines(ctx, p);

  // The lock: the shop's row, so closes of its days take numbers one at a time.
  const [location] = await ctx.lock('dayClose', 'Location', { id: p.locationId });
  if (!location) ctx.reject('NOT_FOUND', "This shop doesn't exist.", { locationId: 'Unknown shop.' });
  if (replacing) {
    const named = await ctx.s.DayClose.findOne({ where: { id: p.replacesDayCloseId }, attributes: ['locationId', 'businessDate'], transaction: ctx.transaction });
    if (!named) ctx.reject('NOT_FOUND', "The close to replace doesn't exist.", { replacesDayCloseId: 'Unknown close.' });
    if (named.locationId !== p.locationId || named.businessDate !== p.businessDate) {
      invalid(ctx, { replacesDayCloseId: 'Name a close of the same shop and day.' });
    }
  }
  const latest = await ctx.s.DayClose.findOne({
    where: { locationId: p.locationId, businessDate: p.businessDate }, order: [['closeNumber', 'DESC']],
    attributes: ['id', 'closeNumber'], transaction: ctx.transaction,
  });
  const inEffect = latest ? latest.id : null;
  const flags = { closedTwice: (p.replacesDayCloseId ?? null) !== inEffect, clockSkew: clockSkew(ctx, at) };
  const closeNumber = latest ? latest.closeNumber + 1 : 1;

  await insertNew(ctx, 'DayClose', {
    id: p.dayCloseId, locationId: p.locationId, deviceId: ctx.device.id, businessDate: p.businessDate, closeNumber,
    replacesDayCloseId: inEffect, replaceReason: p.replaceReason ?? null, startingCashMinor: p.startingCashMinor ?? null,
    notes: p.notes ?? null, flags, closedBy: ctx.user.id, recordedAt: at, receivedAt: ctx.now,
  });
  for (const line of p.lines) {
    await ctx.s.DayCloseLine.create({
      id: randomUUID(), dayCloseId: p.dayCloseId, method: line.method, expectedMinor: line.expectedMinor, countedMinor: line.countedMinor,
      differenceReason: line.differenceReason ?? null, differenceNote: line.differenceNote ?? null,
    }, { transaction: ctx.transaction });
  }
  ctx.stamp('DayClose', { id: p.dayCloseId });
  return { dayCloseId: p.dayCloseId, businessDate: p.businessDate, closeNumber, replacesDayCloseId: inEffect, flags: flagsFor(ctx.membership.role, flags) };
}

module.exports = {
  dayCloseCreate: { roles: ['owner', 'manager'], schema, handler },
};
