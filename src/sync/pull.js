// GET /api/sync/pull (BE5 Part B): a phone asks for everything that changed
// after its cursor (the highest serverSeq it has stored).
//
// - At the start the server reads the business's current lastSeq: the
//   WATERMARK. It then SCANS the next `limit` sequence numbers (since <
//   serverSeq ≤ watermark) and returns the rows this person may see. Rows
//   committed during the pull have numbers above the watermark, so they come
//   in the next pull: nothing is ever skipped.
// - nextCursor is the last number SCANNED (not the last row returned), so a
//   page whose rows are all hidden from this person still moves the cursor on
//   and the phone never gets stuck asking again.
// - Rows are filtered BY ROLE on the server ("Who sees what"): settings,
//   locations, products, sizes, stock rows and customers go to everyone
//   (associates get only the stock fields the stock rule needs); sales go to
//   the owner and managers, and to an associate only when they made them; memberships and devices
//   only to the owner. `teamMember` (names only, from the same Membership
//   rows) to the owner and managers, so their phones can show who recorded
//   what; never a phone number or email. FIELDS are filtered too: a product's or size's
//   costMinor is in the owner's rows only; for everyone else the field is
//   left out entirely (not sent as null), so it never reaches their phone.

const { Op } = require('sequelize');
const { SYNCED_MODELS } = require('../models');
const { scoped } = require('../services/scoped');
const { readWatermark } = require('./runOperation');
const { saleView, correctionView, flagsFor } = require('../services/saleView');

const MAX_LIMIT = 500;

// Which roles receive each row type.
const VISIBLE_TO = {
  settings: ['owner', 'manager', 'associate'],
  location: ['owner', 'manager', 'associate'],
  membership: ['owner'],
  device: ['owner'],
  product: ['owner', 'manager', 'associate'],
  size: ['owner', 'manager', 'associate'],
  stockMovement: ['owner', 'manager', 'associate'],
  stockCount: ['owner', 'manager', 'associate'],
  customer: ['owner', 'manager', 'associate'],
  sale: ['owner', 'manager', 'associate'], // associates: their OWN sales only (FOR_ASSOCIATES below)
  repayment: ['owner', 'manager', 'associate'], // associates: their own, never a reversal
  debtWriteOff: ['owner', 'manager'],
  openingDebt: ['owner', 'manager'],
  teamMember: ['owner', 'manager'], // names only: who recorded what
  correction: ['owner', 'manager', 'associate'], // BE10: associates only theirs (FOR_ASSOCIATES)
  expenseCategory: ['owner', 'manager', 'associate'], // BE11: names, to pick one
  expense: ['owner', 'manager', 'associate'], // BE11: associates their own, no reversals (FOR_ASSOCIATES)
  reminder: ['owner', 'manager'], // BE13: reminders sent ("Remind today" is theirs only)
  dayClose: ['owner', 'manager'], // BE12: they close the day; associates have no "Close the day"
};

// Row types made from a table that already has its own type: [model, type,
// extra where]. teamMember comes from Membership rows of people who JOINED
// (invitedName is null): a pending, declined or never-accepted invitation
// carries only the name the owner typed and is left out, so an account's
// own name is never shown before its owner accepts.
const EXTRA_TYPES = [['Membership', 'teamMember', { invitedName: null }]];

// What an associate receives of a row type that isn't all theirs to see
// ("Who sees what"): only what they recorded themselves, and no reversals.
const FOR_ASSOCIATES = {
  sale: (userId) => ({ recordedBy: userId }),
  repayment: (userId) => ({ recordedBy: userId, correctsRepaymentId: null }),
  // BE10: corrections they recorded OR that correct their own sales (owner's decision, 19 Nov 2026).
  correction: (userId) => ({ [Op.or]: [{ recordedBy: userId }, { originalSaleRecordedBy: userId }] }),
  // BE11: their own expenses, never a reversal (owner's decision, 30 Nov 2026).
  expense: (userId) => ({ recordedBy: userId, correctsExpenseId: null }),
};

// BIGINT money columns can come back as strings: always send numbers (or null).
const num = (v) => (v === null || v === undefined ? null : Number(v));
// The cost field, for the owner only (an empty object for everyone else).
const costFor = (role, r) => (role === 'owner' ? { costMinor: num(r.costMinor) } : {});

// How each row type is sent to someone with `role` (only these fields; never
// a key, hash or password, and cost only to the owner).
const VIEWS = {
  settings: (r) => ({
    businessId: r.businessId, businessName: r.businessName, receiptPhone: r.receiptPhone ?? null, receiptNote: r.receiptNote ?? null,
    paymentMethods: r.paymentMethods, defaultLanguage: r.defaultLanguage, lowStockThreshold: r.lowStockThreshold,
    returnPeriodDays: r.returnPeriodDays, defaultCreditLimitMinor: r.defaultCreditLimitMinor === null ? null : Number(r.defaultCreditLimitMinor),
    version: r.version, updatedBy: r.updatedBy ?? null, updatedAt: r.updatedAt,
  }),
  location: (r) => ({ id: r.id, name: r.name, type: r.type }),
  // Invitation rows show only the name the owner typed (never the account's own).
  membership: (r) => {
    const fromInvitation = Boolean(r.invitedName);
    return {
      id: r.id, userId: fromInvitation ? null : r.userId, name: fromInvitation ? r.invitedName : r.user?.name ?? null,
      phone: r.user?.phone ?? null, role: r.role,
      status: r.isActive ? 'active' : !r.removedAt ? 'invited' : r.declinedAt ? 'declined' : 'removed',
      invitedAt: r.invitedAt ?? null, joinedAt: r.createdAt, removedAt: r.removedAt ?? null,
    };
  },
  // Names only (never phone or email): userId identifies the person
  // (recordedBy, updatedBy… in other rows); active is false once removed.
  teamMember: (r) => ({ userId: r.userId, name: r.user?.name ?? null, role: r.role, active: Boolean(r.isActive) }),
  // BE11. Categories: names to pick from (everyone).
  expenseCategory: (r) => ({ id: r.id, name: r.name, isActive: r.isActive, version: r.version, updatedAt: r.updatedAt }),
  // An expense, with everything the day's figures (BE12) need: amount,
  // method, business day, the reversal link and who recorded it.
  expense: (r, role) => ({
    id: r.id, locationId: r.locationId, categoryId: r.categoryId ?? null, description: r.description ?? null,
    amountMinor: num(r.amountMinor), method: r.method, spentOn: r.spentOn ?? null, businessDate: r.businessDate,
    correctsExpenseId: r.correctsExpenseId ?? null, correctionReason: r.correctionReason ?? null,
    flags: flagsFor(role, r.flags), recordedBy: r.recordedBy, recordedAt: r.recordedAt, receivedAt: r.receivedAt,
  }),
  // A day close (BE12) with its counted lines inside; the latest close of a
  // shop's day (highest closeNumber) is the one in effect.
  dayClose: (r, role) => ({
    id: r.id, locationId: r.locationId, deviceId: r.deviceId, businessDate: r.businessDate, closeNumber: r.closeNumber,
    replacesDayCloseId: r.replacesDayCloseId ?? null, replaceReason: r.replaceReason ?? null,
    startingCashMinor: num(r.startingCashMinor), notes: r.notes ?? null, flags: flagsFor(role, r.flags),
    closedBy: r.closedBy, recordedAt: r.recordedAt, receivedAt: r.receivedAt,
    lines: [...(r.lines ?? [])].sort((a, b) => (a.method < b.method ? -1 : 1)).map((l) => ({
      method: l.method, expectedMinor: num(l.expectedMinor), countedMinor: num(l.countedMinor),
      differenceMinor: num(l.countedMinor) - num(l.expectedMinor),
      differenceReason: l.differenceReason ?? null, differenceNote: l.differenceNote ?? null,
    })),
  }),
  // A reminder that was sent (Send tapped), for the reminder rule on the phone.
  reminder: (r) => ({
    id: r.id, customerId: r.customerId, channel: r.channel, flags: r.flags,
    recordedBy: r.recordedBy, recordedAt: r.recordedAt, receivedAt: r.receivedAt,
  }),
  device: (r) => ({
    id: r.id, deviceCode: r.deviceCode, name: r.name, userId: r.userId, isActive: r.isActive,
    lastSeenAt: r.lastSeenAt ?? null, lastSyncAt: r.lastSyncAt ?? null, lockedUntil: r.signatureLockedUntil ?? null,
    registeredAt: r.createdAt, revokedAt: r.revokedAt ?? null,
  }),
  product: (r, role) => ({
    id: r.id, name: r.name, type: r.type, unit: r.unit, unitLabel: r.unitLabel ?? null, unitScale: r.unitScale,
    retailMinor: num(r.retailMinor), wholesaleMinor: num(r.wholesaleMinor), ...costFor(role, r),
    lowStockLevelUnits: r.lowStockLevelUnits ?? null, lowStockWarnings: r.lowStockWarnings,
    isHidden: r.isHidden, photoId: r.photoId ?? null, version: r.version, updatedBy: r.updatedBy ?? null, updatedAt: r.updatedAt,
  }),
  size: (r, role) => ({
    id: r.id, productId: r.productId, label: r.label, sortOrder: r.sortOrder,
    retailMinor: num(r.retailMinor), wholesaleMinor: num(r.wholesaleMinor), ...costFor(role, r),
    isActive: r.isActive, version: r.version, updatedBy: r.updatedBy ?? null, updatedAt: r.updatedAt,
  }),
  // Stock rows: associates get only what the stock rule needs (quantities
  // and times); the type, reason, note, who recorded it and the flags go to
  // the owner and managers.
  stockMovement: (r, role) => ({
    id: r.id, locationId: r.locationId, productId: r.productId, sizeId: r.sizeId ?? null,
    quantityUnits: r.quantityUnits, recordedAt: r.recordedAt, receivedAt: r.receivedAt,
    ...(role === 'associate' ? {} : {
      type: r.type, reason: r.reason ?? null, note: r.note ?? null, flags: r.flags, recordedBy: r.recordedBy, saleId: r.saleId ?? null,
      correctionId: r.correctionId ?? null,
    }),
  }),
  stockCount: (r, role) => ({
    id: r.id, locationId: r.locationId, productId: r.productId, sizeId: r.sizeId ?? null,
    countedUnits: r.countedUnits, recordedAt: r.recordedAt, receivedAt: r.receivedAt,
    ...(role === 'associate' ? {} : {
      baselineUnits: r.baselineUnits, reason: r.reason ?? null, note: r.note ?? null, recordedBy: r.recordedBy,
    }),
  }),
  // Customers (BE8): everyone, to sell on credit and collect (Who sees what).
  // remindersPausedUntil (BE13) only for the owner and managers: associates
  // have no "Remind today" list (F-17), so the field isn't sent to them.
  customer: (r, role) => ({
    id: r.id, name: r.name, phone: r.phone ?? null, language: r.language, isHidden: r.isHidden,
    creditLimitMinor: num(r.creditLimitMinor), balanceMinor: num(r.balanceMinor), oldestUnpaidAt: r.oldestUnpaidAt ?? null,
    ...(role === 'associate' ? {} : { remindersPausedUntil: r.remindersPausedUntil ?? null }),
    version: r.version, updatedAt: r.updatedAt,
  }),
  // A sale with its lines and payments inside (one row, never split across
  // pages); cost and some flags by role (src/services/saleView.js).
  sale: (r, role) => saleView(r, role),
  correction: (r, role) => correctionView(r, role),
  // Debts (BE9). A reversal has corrects…Id and correctionReason; the
  // original stays as it was (show "Corrected"/"Reversed" under it).
  repayment: (r, role) => ({
    id: r.id, customerId: r.customerId, deviceId: r.deviceId, receiptNumber: r.receiptNumber, amountMinor: num(r.amountMinor), method: r.method,
    note: r.note ?? null, correctsRepaymentId: r.correctsRepaymentId ?? null, correctionReason: r.correctionReason ?? null,
    flags: flagsFor(role, r.flags), recordedBy: r.recordedBy, recordedAt: r.recordedAt, receivedAt: r.receivedAt,
  }),
  debtWriteOff: (r) => ({
    id: r.id, customerId: r.customerId, amountMinor: num(r.amountMinor), reason: r.reason, note: r.note ?? null,
    correctsDebtWriteOffId: r.correctsDebtWriteOffId ?? null, correctionReason: r.correctionReason ?? null,
    recordedBy: r.recordedBy, recordedAt: r.recordedAt, receivedAt: r.receivedAt,
  }),
  openingDebt: (r) => ({
    id: r.id, customerId: r.customerId, amountMinor: num(r.amountMinor), owedSince: r.owedSince, note: r.note ?? null,
    correctsOpeningDebtId: r.correctsOpeningDebtId ?? null, correctionReason: r.correctionReason ?? null,
    recordedBy: r.recordedBy, recordedAt: r.recordedAt, receivedAt: r.receivedAt,
  }),
};

// Extra reading options per model (the sale's lines and payments come with it).
function includeFor(models, modelName) {
  if (modelName === 'Membership' || modelName === 'Device') return [{ model: models.User, as: 'user', attributes: ['id', 'name', 'phone'] }];
  if (modelName === 'Sale') return [{ model: models.SaleItem, as: 'items' }, { model: models.SalePayment, as: 'payments' }];
  if (modelName === 'Correction') return [{ model: models.CorrectionItem, as: 'items' }];
  if (modelName === 'DayClose') return [{ model: models.DayCloseLine, as: 'lines' }];
  return [];
}

// Reads one page for the person in `req` (business, membership from requireAuth).
async function pullPage(deps, req, { since, limit }) {
  const models = deps.getModels();
  const s = scoped(req, models);
  const role = req.membership.role;

  const watermark = Number(await readWatermark(models, req.business.id));
  const upper = Math.min(since + limit, watermark);
  const rows = [];
  if (upper > since) {
    const types = [...Object.entries(SYNCED_MODELS).map(([modelName, type]) => [modelName, type, {}]), ...EXTRA_TYPES];
    for (const [modelName, type, extraWhere] of types) {
      if (!VISIBLE_TO[type].includes(role)) continue;
      const where = { ...extraWhere, serverSeq: { [Op.gt]: since, [Op.lte]: upper } };
      if (role === 'associate' && FOR_ASSOCIATES[type]) Object.assign(where, FOR_ASSOCIATES[type](req.user.id));
      const found = await s[modelName].findAll({ where, include: includeFor(models, modelName) });
      for (const r of found) rows.push({ type, serverSeq: Number(r.serverSeq), data: VIEWS[type](r, role) });
    }
  }
  rows.sort((a, b) => a.serverSeq - b.serverSeq);
  const nextCursor = Math.max(since, upper);
  return { rows, nextCursor, hasMore: nextCursor < watermark, watermark };
}

module.exports = { pullPage, MAX_LIMIT, VISIBLE_TO, VIEWS };
