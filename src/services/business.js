// Changes to the Business row itself (its locale facts). The Business table
// is keyed by its own id, not by a businessId column, so scoped() doesn't
// cover it; this service is where those few changes live, always for the
// business requireAuth chose (never one named by the request).

const { AppError } = require('../lib/errors');
const locale = require('../locale');
const { recordChange } = require('./changeLog');
const { stampSequence } = require('../sync/runOperation');

// Changes a business's country, currency and/or time zone, inside
// `transaction`, and records it in the ChangeLog. Refused with 409
// CURRENCY_LOCKED once the business has its first money record
// (moneyRecordedAt): from then on amounts and business days would mean
// something else. Changing the country also resets the currency, time zone
// and payment methods to that country's defaults, unless given.
async function updateLocale(models, transaction, { businessId, changedBy, now, changes }) {
  const business = await models.Business.findByPk(businessId, { transaction });
  if (business.moneyRecordedAt) {
    throw new AppError(409, 'CURRENCY_LOCKED', "The country, currency and time zone can't change once money has been recorded.");
  }

  const countryCode = changes.country ?? business.country;
  const rules = locale.country(countryCode);
  const next = {
    country: countryCode,
    currency: changes.currency ?? (changes.country ? rules.currency : business.currency),
    timezone: changes.timezone ?? (changes.country ? rules.timezones[0] : business.timezone),
  };
  if (!locale.isCurrency(next.currency)) {
    throw new AppError(400, 'VALIDATION_FAILED', 'Check the highlighted fields.', { currency: 'Choose a supported currency.' });
  }
  if (!rules.timezones.includes(next.timezone)) {
    throw new AppError(400, 'VALIDATION_FAILED', 'Check the highlighted fields.', { timezone: "Choose one of this country's time zones." });
  }

  const before = { country: business.country, currency: business.currency, timezone: business.timezone };
  await business.update(next, { transaction });
  const countryChanged = Boolean(changes.country && changes.country !== before.country);
  if (countryChanged) {
    await models.BusinessSettings.update({ paymentMethods: [...rules.paymentMethods] }, { where: { businessId }, transaction });
  }
  await recordChange(models, transaction, {
    businessId, entity: 'business', entityId: businessId, changedBy, changedAt: now, before, after: next,
  });
  // The settings row changed (payment methods): phones must pull it again. Last step.
  if (countryChanged) await stampSequence(models, transaction, businessId, [{ model: 'BusinessSettings', where: {} }]);
  return business;
}

// Closing a business (BE15, Decision F-23). The owner asks; staff lose access
// at once (requireAuth answers BUSINESS_CLOSING to everyone but the owner on
// the download and cancel routes); everything is deleted 30 days later by
// the purge support script (deleteBusinessData). Nobody's sessionVersion
// changes: their other businesses keep working (ADR-19).
const GRACE_DAYS = 30;

// Marks the business as closing, inside `transaction`, with who asked and
// when; recorded in the ChangeLog. Returns { closeRequestedAt, deleteAfter }.
// No row lock (only runOperation locks rows): the change is ONE conditional
// UPDATE (… WHERE status = 'active'), so two requests at once can't both
// close it, and a close racing a cancel ends in one clear state.
async function requestClose(models, transaction, { businessId, userId, now }) {
  const business = await models.Business.findByPk(businessId, { transaction });
  if (business.isPractice) throw new AppError(403, 'FORBIDDEN', "A practice shop can't be closed: it closes with its business.");
  const [changed] = await models.Business.update(
    { status: 'closing', closeRequestedAt: now, closeRequestedBy: userId },
    { where: { id: businessId, status: 'active' }, transaction },
  );
  if (changed === 0) throw new AppError(403, 'BUSINESS_CLOSING', 'This business is already closing.');
  // Its practice shop closes with it (BE16).
  await models.Business.update({ status: 'closing', closeRequestedAt: now, closeRequestedBy: userId }, { where: { practiceForBusinessId: businessId }, transaction });
  await recordChange(models, transaction, {
    businessId, entity: 'business', entityId: businessId, changedBy: userId, changedAt: now,
    before: { status: 'active' }, after: { status: 'closing', closeRequestedAt: now.toISOString() },
  });
  return { closeRequestedAt: now, deleteAfter: new Date(now.getTime() + GRACE_DAYS * 24 * 60 * 60 * 1000) };
}

// Cancels closing (the owner, within the 30 days), inside `transaction`:
// the business is active again and the staff's access comes back.
async function cancelClose(models, transaction, { businessId, userId, now }) {
  const business = await models.Business.findByPk(businessId, { transaction });
  const before = { status: 'closing', closeRequestedAt: business?.closeRequestedAt?.toISOString() ?? null };
  const [changed] = await models.Business.update(
    { status: 'active', closeRequestedAt: null, closeRequestedBy: null },
    { where: { id: businessId, status: 'closing' }, transaction },
  );
  if (changed === 0) throw new AppError(409, 'NOT_CLOSING', 'This business is not closing.');
  await models.Business.update({ status: 'active', closeRequestedAt: null, closeRequestedBy: null }, { where: { practiceForBusinessId: businessId }, transaction });
  await recordChange(models, transaction, {
    businessId, entity: 'business', entityId: businessId, changedBy: userId, changedAt: now, before, after: { status: 'active' },
  });
}

module.exports = { updateLocale, requestClose, cancelClose, GRACE_DAYS };
