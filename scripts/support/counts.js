// Support script (BE17, Epic 0 AC43): a few numbers about the whole service.
// Read only (nothing is changed, so nothing is written to SupportAction),
// and only counts: never a name, number or amount. Practice shops are left
// out everywhere (they're copies of real businesses, not more customers).
//
//   npm run support:counts -- --reason "<why>"
//
// - businesses: active and closing;
// - people with an account;
// - phones: registered and active, and seen in the last 7 days;
// - records synced today (UTC day): operations saved, and those rejected.

const { options, reasonOf, REASON_REQUIRED, runScript } = require('./common');

const DAY_MS = 24 * 60 * 60 * 1000;

// The script itself (dependencies passed in so tests can run it). Returns
// the exit code. Also returns the numbers through `onCounts` (tests).
async function counts({ argv, sequelize, now = new Date(), print, onCounts }) {
  const opts = options(argv);
  if (!reasonOf(opts)) { print(REASON_REQUIRED); return 1; }

  // One read query, returning one row of numbers.
  const one = async (sql, replacements = {}) => {
    const [row] = await sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });
    return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v ?? 0)]));
  };
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  const result = {
    ...(await one(`SELECT SUM(status = 'active') AS activeBusinesses, SUM(status = 'closing') AS closingBusinesses
                   FROM Business WHERE isPractice = 0`)),
    ...(await one('SELECT COUNT(*) AS people FROM User')),
    ...(await one(`SELECT COUNT(*) AS activePhones, SUM(d.lastSeenAt >= :weekAgo) AS phonesSeenLast7Days
                   FROM Device d JOIN Business b ON b.id = d.businessId WHERE b.isPractice = 0 AND d.isActive = 1`, { weekAgo })),
    ...(await one(`SELECT SUM(p.status = 'saved') AS recordsSyncedToday, SUM(p.status = 'rejected') AS recordsRejectedToday
                   FROM ProcessedOperation p JOIN Business b ON b.id = p.businessId WHERE b.isPractice = 0 AND p.processedAt >= :todayStart`, { todayStart })),
  };

  print(`Businesses: ${result.activeBusinesses} active, ${result.closingBusinesses} closing (practice shops not counted)`);
  print(`People with an account: ${result.people}`);
  print(`Phones: ${result.activePhones} registered and active, ${result.phonesSeenLast7Days} seen in the last 7 days`);
  print(`Records synced today (${todayStart.toISOString().slice(0, 10)}, UTC): ${result.recordsSyncedToday} saved, ${result.recordsRejectedToday} rejected`);
  onCounts?.(result);
  return 0;
}

if (require.main === module) runScript(counts);

module.exports = { counts };
