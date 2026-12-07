// Locale endpoints (BE4.5):
// - GET /api/reference: the supported countries, currencies, languages and
//   payment methods, with names and money-writing rules. Public (the
//   sign-up screen needs it before anyone is signed in).
// - PATCH /api/business/locale: the owner changes the business's country,
//   currency or time zone, only until the first money record (then 409
//   CURRENCY_LOCKED).
// - POST /api/business/close and DELETE /api/business/close (BE15): the owner
//   closes the business (password and its name typed again) or cancels
//   within 30 days. See src/services/business.js.

const { z } = require('zod');
const locale = require('../locale');
const { parseBody, fieldRules } = require('../lib/validation');
const { requireSession } = require('../lib/session');
const { requireAuth, requireRole, requireRealBusiness } = require('../middleware/requireAuth');
const { requireDevice } = require('../middleware/requireDevice');
const { updateLocale, requestClose, cancelClose } = require('../services/business');
const { checkCurrentPassword } = require('./auth');
const { fieldError } = require('../lib/validation');
const { dateIn } = require('../lib/time');
const { scoped } = require('../services/scoped');

// A name as people type it: spaces trimmed and squeezed, capitals ignored.
const sameName = (a, b) => (a ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase() === (b ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

// POST /api/business/close: { currentPassword, confirmName }. The password is
// checked first (counted with the other password checks), then the name the
// owner typed against the business's own. Staff lose access at once; the
// owner is emailed after the commit (the answer doesn't depend on it).
function closeBusiness(deps) {
  const schema = z.object({ currentPassword: z.string().min(1, 'Enter your password.').max(128), confirmName: z.string().max(120) });
  return async function handleClose(req, res) {
    const body = parseBody(schema, req.body);
    await checkCurrentPassword(deps, req, res, body.currentPassword);
    const models = deps.getModels();
    const settings = await scoped(req, models).BusinessSettings.findOne();
    if (!sameName(body.confirmName, settings.businessName)) {
      throw fieldError('confirmName', `Type the business name exactly as it is: ${settings.businessName}`);
    }
    const now = new Date(deps.now());
    const { deleteAfter } = await deps.runTransaction((transaction) => requestClose(models, transaction, { businessId: req.business.id, userId: req.user.id, now }));
    const deleteOn = dateIn(req.business.timezone, deleteAfter.getTime());
    let emailSent = null;
    if (req.user.email) {
      emailSent = await deps.email.sendEmail({
        to: req.user.email, template: 'business_closing', language: req.user.language, userId: req.user.id,
        data: { name: req.user.name, businessName: settings.businessName, deleteOn },
      });
    }
    res.json({ status: 'closing', closeRequestedAt: now.toISOString(), closesOn: deleteOn, emailSent });
  };
}

// DELETE /api/business/close: the owner cancels closing within the 30 days.
function cancelClosing(deps) {
  return async function handleCancel(req, res) {
    const now = new Date(deps.now());
    await deps.runTransaction((transaction) => cancelClose(deps.getModels(), transaction, { businessId: req.business.id, userId: req.user.id, now }));
    res.json({ status: 'active', closesOn: null });
  };
}

// GET /api/reference: the reference tables, the same for everyone.
function reference() {
  return function handleReference(req, res) {
    res.json(locale.referenceData());
  };
}

// PATCH /api/business/locale: { country?, currency?, timezone? }, at least one.
function changeLocale(deps) {
  const schema = z.object({
    country: fieldRules.country().optional(),
    currency: z.string().trim().toUpperCase().optional(),
    timezone: z.string().trim().max(40).optional(),
  }).refine((b) => b.country || b.currency || b.timezone, { message: 'Give a country, currency or time zone to change.' });

  return async function handleChangeLocale(req, res) {
    const body = parseBody(schema, req.body);
    const models = deps.getModels();
    const now = new Date(deps.now());
    const business = await deps.runTransaction((transaction) => updateLocale(models, transaction, {
      businessId: req.business.id, changedBy: req.user.id, now, changes: body,
    }));
    res.json({
      country: business.country,
      currency: locale.currencyForPhone(business.currency),
      timezone: business.timezone,
      localeLocked: Boolean(business.moneyRecordedAt),
    });
  };
}

const businessRoutes = [
  { method: 'GET', path: '/api/reference', business: false, signed: false, build: () => [reference()] },
  { method: 'PATCH', path: '/api/business/locale', business: true, signed: true, build: (d) => [requireSession(d), requireAuth(d), requireDevice(d), requireRole('owner'), requireRealBusiness, changeLocale(d)] },
  { method: 'POST', path: '/api/business/close', business: true, signed: true, build: (d) => [requireSession(d), requireAuth(d), requireDevice(d), requireRole('owner'), requireRealBusiness, closeBusiness(d)] },
  // Cancel works WHILE closing (the owner only): requireAuth's allowClosing.
  { method: 'DELETE', path: '/api/business/close', business: true, signed: true, build: (d) => [requireSession(d), requireAuth(d, { allowClosing: true }), requireDevice(d), requireRole('owner'), requireRealBusiness, cancelClosing(d)] },
];

module.exports = { businessRoutes };
