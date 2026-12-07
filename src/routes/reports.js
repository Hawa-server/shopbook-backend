// Report endpoints. BE13: GET /api/reports/reminders, the "Remind today"
// list worked out on the server (owner and manager). The phone builds the
// same list offline with the same rule; this is the check. BE12:
// GET /api/reports/day, the daily summary of any day up to today (owner and
// manager; profit owner only), with the day rule the phone also uses.

const { requireSession } = require('../lib/session');
const { requireAuth, requireRole } = require('../middleware/requireAuth');
const { requireDevice } = require('../middleware/requireDevice');
const { scoped } = require('../services/scoped');
const { remindersDue } = require('../services/reminders');
const { dateIn } = require('../lib/time');
const { dayReport } = require('../services/dayReport');
const { AppError } = require('../lib/errors');

// GET /api/reports/reminders: { today, timezone, customers: [...] }.
function reminders(deps) {
  return async function handleReminders(req, res) {
    const now = deps.now();
    const customers = await remindersDue(scoped(req, deps.getModels()), { business: req.business, now });
    res.json({ today: dateIn(req.business.timezone, now), timezone: req.business.timezone, customers });
  };
}

// GET /api/reports/day?date=YYYY-MM-DD (default: today in the business's
// time zone). Any past day; never a future one.
function day(deps) {
  return async function handleDay(req, res) {
    const now = deps.now();
    const today = dateIn(req.business.timezone, now);
    const date = req.query.date ?? today;
    const valid = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`))
      && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
    if (!valid) throw new AppError(400, 'VALIDATION_FAILED', 'Check the highlighted fields.', { date: 'Give a day as YYYY-MM-DD.' });
    if (date > today) throw new AppError(400, 'VALIDATION_FAILED', 'Check the highlighted fields.', { date: "A day in the future has no figures yet." });
    res.json(await dayReport(scoped(req, deps.getModels()), { business: req.business, date, role: req.membership.role, now }));
  };
}

const reportRoutes = [
  {
    method: 'GET', path: '/api/reports/day', business: true, signed: true,
    build: (d) => [requireSession(d), requireAuth(d), requireDevice(d), requireRole('owner', 'manager'), day(d)],
  },
  {
    method: 'GET', path: '/api/reports/reminders', business: true, signed: true,
    build: (d) => [requireSession(d), requireAuth(d), requireDevice(d), requireRole('owner', 'manager'), reminders(d)],
  },
];

module.exports = { reportRoutes };
