// "Download my records" (BE15): GET /api/export/:kind.csv, the owner's CSV
// files (products, customers, sales, repayments, expenses). Owner only (cost
// prices are in them), signed, and still allowed while the business is
// closing, so the owner can take her records before they're deleted.
// The file is streamed line by line (src/services/exports.js).

const { once } = require('node:events');
const { requireSession } = require('../lib/session');
const { requireAuth, requireRole } = require('../middleware/requireAuth');
const { requireDevice } = require('../middleware/requireDevice');
const { AppError } = require('../lib/errors');
const { fieldError } = require('../lib/validation');
const { scoped } = require('../services/scoped');
const { KINDS, DATED, contextFor } = require('../services/exports');
const { BOM } = require('../lib/csv');
const { limit } = require('./auth');

const MAX_DAYS = 366;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// A real calendar date (YYYY-MM-DD), not e.g. 2026-02-30.
const realDate = (d) => typeof d === 'string' && DATE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

// Checks ?from=&to= for a dated file: both real dates, from ≤ to, at most 366 days.
function dateRange(query) {
  const { from, to } = query;
  if (!realDate(from)) throw fieldError('from', 'Give the first day as YYYY-MM-DD.');
  if (!realDate(to)) throw fieldError('to', 'Give the last day as YYYY-MM-DD.');
  if (from > to) throw fieldError('to', 'The last day must be on or after the first day.');
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 + 1;
  if (days > MAX_DAYS) throw fieldError('to', `Choose at most ${MAX_DAYS} days.`);
  return { from, to };
}

// GET /api/export/:kind.csv: checks everything BEFORE the first byte is sent
// (so an error is still a normal error answer), then streams the file.
function exportFile(deps) {
  return async function handleExport(req, res) {
    const { kind } = req.params;
    if (!Object.hasOwn(KINDS, kind)) throw new AppError(404, 'NOT_FOUND', 'Not found');
    const range = DATED.has(kind) ? dateRange(req.query) : null;
    limit(deps.limiters.exportByUser, `user:${req.user.id}`, res);
    const s = scoped(req, deps.getModels());
    const ctx = await contextFor(s, req.business);
    const name = range ? `${kind}-${range.from}-to-${range.to}.csv` : `${kind}.csv`;
    res.status(200);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${name}"`);
    try {
      res.write(BOM);
      for await (const chunk of KINDS[kind](s, ctx, range)) {
        if (!res.write(chunk)) await once(res, 'drain');
      }
      res.end();
    } catch (err) {
      // Too late for an error answer: cut the download so the phone sees it failed.
      deps.logger.error('export_failed', { kind, requestId: req.id, errorName: err.name });
      res.destroy(err);
    }
  };
}

const exportRoutes = [
  {
    method: 'GET', path: '/api/export/:kind.csv', business: true, signed: true,
    build: (d) => [requireSession(d), requireAuth(d, { allowClosing: true }), requireDevice(d), requireRole('owner'), exportFile(d)],
  },
];

module.exports = { exportRoutes };
