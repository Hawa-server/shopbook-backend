// The practice shop's endpoints (BE16). Both are called for the REAL business
// (X-Business is the real shop, signed by the phone's key there):
// - POST /api/practice/open: any member; makes the practice shop the first time.
// - POST /api/practice/reset: the owner; fresh samples, a new practiceNumber.
// After opening, the app syncs the practice shop like any other business.

const { requireSession } = require('../lib/session');
const { requireAuth, requireRole, requireRealBusiness } = require('../middleware/requireAuth');
const { requireDevice } = require('../middleware/requireDevice');
const { openPractice, resetPractice } = require('../services/practice');
const { limit } = require('./auth');

// What both endpoints answer about the practice shop.
const view = (practice) => ({ businessId: practice.id, practiceNumber: practice.practiceNumber });

// POST /api/practice/open: 201 when it was made now, 200 when it existed.
function open(deps) {
  return async function handleOpen(req, res) {
    const now = new Date(deps.now());
    const { practice, created } = await deps.runTransaction((transaction) => openPractice(deps.getModels(), transaction, { businessId: req.business.id, now }));
    res.status(created ? 201 : 200).json({ practice: view(practice) });
  };
}

// POST /api/practice/reset: 404 if it was never opened.
function reset(deps) {
  return async function handleReset(req, res) {
    limit(deps.limiters.practiceResetByUser, `user:${req.user.id}`, res);
    const practice = await resetPractice(deps, { businessId: req.business.id, userId: req.user.id, now: new Date(deps.now()) });
    res.json({ practice: view(practice) });
  };
}

const member = (d) => [requireSession(d), requireAuth(d), requireDevice(d)];

const practiceRoutes = [
  { method: 'POST', path: '/api/practice/open', business: true, signed: true, build: (d) => [...member(d), requireRealBusiness, open(d)] },
  { method: 'POST', path: '/api/practice/reset', business: true, signed: true, build: (d) => [...member(d), requireRole('owner'), requireRealBusiness, reset(d)] },
];

module.exports = { practiceRoutes };
