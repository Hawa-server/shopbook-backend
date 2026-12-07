// Support script (BE15): deletes businesses whose owner closed them at least
// 30 days ago, through deleteBusinessData (the only code that deletes a
// business's records). Run from the developer's laptop, never from the app.
//
//   npm run support:purge-closed -- --reason "<why>"
//       Lists the closing businesses: which are due, and when the others will be.
//       Read only.
//   npm run support:purge-closed -- --business <id> --backup-taken <YYYY-MM-DD> --confirm-name "<business name>" --reason "<why>"
//       Deletes ONE due business. Refuses unless:
//       - the business is closing and its 30 days are over (deleteBusinessData checks again);
//       - --backup-taken is TODAY's date (this laptop's calendar): take a
//         database backup first, then say so (the script can't see backups);
//       - --confirm-name is the business's name exactly (capitals and spaces ignored).
//       Deletes the photo files first, then every row, and writes a
//       SupportAction (who ran it, why, and how much was deleted).
// Like every support script (BE17), it refuses to run without --reason.
//
// Development: reads .env. Production: run by the project owner only, with
// their own production settings (the photo storage values are needed too,
// to delete the photo files). Claude Code writes this script but never runs
// it against production.

const { Op } = require('sequelize');
const { createPhotoStorage } = require('../../src/lib/photoStorage');
const { deleteBusinessData, DeleteRefused, GRACE_DAYS } = require('../../src/services/deleteBusinessData');
const { options, reasonOf, REASON_REQUIRED, localToday, sameName, whoRuns, runScript } = require('./common');

const DAY_MS = 24 * 60 * 60 * 1000;

// The script itself, with its dependencies passed in (so tests can run it).
// `print` writes one line. Returns the exit code (0 done, 1 refused).
async function purgeClosed({ argv, models, sequelize, runTransaction, storage, now = new Date(), user = whoRuns(), print }) {
  const opts = options(argv);
  const reason = reasonOf(opts);
  if (!reason) { print(REASON_REQUIRED); return 1; }
  const closing = await models.Business.findAll({
    where: { status: 'closing', closeRequestedAt: { [Op.ne]: null }, isPractice: false }, // a practice shop goes with its business
    include: [{ model: models.BusinessSettings, as: 'settings' }], order: [['closeRequestedAt', 'ASC']],
  });

  if (!opts.business) {
    if (closing.length === 0) { print('No business is closing.'); return 0; }
    for (const b of closing) {
      const due = new Date(new Date(b.closeRequestedAt).getTime() + GRACE_DAYS * DAY_MS);
      print(`${b.id}  "${b.settings?.businessName ?? ''}"  closing since ${new Date(b.closeRequestedAt).toISOString()}  ${due <= now ? 'DUE: can be deleted' : `not before ${due.toISOString()}`}`);
    }
    print('To delete one: npm run support:purge-closed -- --business <id> --backup-taken <today> --confirm-name "<name>" --reason "<why>"');
    return 0;
  }

  const refuse = (why) => { print(`Refused: ${why} Nothing was deleted.`); return 1; };
  const business = closing.find((b) => b.id === opts.business);
  if (!business) return refuse('that business is not closing (or does not exist).');
  if (opts['backup-taken'] !== localToday(now)) return refuse(`--backup-taken must be today's date (${localToday(now)}): take a database backup first.`);
  if (!sameName(opts['confirm-name'], business.settings?.businessName)) return refuse('--confirm-name is not this business\'s name.');

  try {
    const result = await deleteBusinessData({ models, sequelize, runTransaction, storage }, {
      businessId: business.id, reason: 'purge_closed', performedBy: user,
      note: reason, now,
    });
    const rows = Object.values(result.rows).reduce((a, b) => a + b, 0);
    print(`Deleted "${business.settings?.businessName ?? ''}" (${business.id}): ${result.photos} photo file(s) and ${rows} row(s). Logged in SupportAction.`);
    return 0;
  } catch (err) {
    if (err instanceof DeleteRefused) return refuse(err.message);
    throw err;
  }
}

// From the command line: the full settings check (it deletes photo files,
// so the photo storage settings are needed too).
if (require.main === module) runScript(purgeClosed, { fullConfig: true, extraDeps: (config) => ({ storage: createPhotoStorage(config) }) });

module.exports = { purgeClosed, localToday };
