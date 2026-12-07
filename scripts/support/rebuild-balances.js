// Support script (BE17): repairs a business's customer balances after
// `check:balances` reported a difference. Run it ONLY after taking a backup.
//
//   npm run support:rebuild-balances -- --business <id> --backup-taken <YYYY-MM-DD> --reason "<why>"
//
// What it does:
// 1. runs the balance check for THIS business (read only) to find the
//    customers whose stored balance, "owed since" or worked-out rows (debt
//    lots, credit lots, allocations) differ from a rebuild from scratch;
// 2. for each of them, in its OWN transaction: locks the customer (the same
//    lock a sync takes, through runOperation's runSupportWork, so a sale or
//    repayment for that customer arriving at the same moment waits its
//    turn), rebuilds the worked-out rows and the cached balance from the
//    permanent records (debtLots.rebuildFull, the same code every sync
//    uses), gives the customer a new sequence number if the balance changed
//    (so phones pull the corrected balance), and writes a SupportAction
//    with the balance before and after, all in that one transaction;
// 3. runs the check again and says whether the business is now consistent.
//
// The permanent records (sales, repayments, write-offs…) are only READ:
// nothing here can change them. Not for practice shops (reset them instead).
// --backup-taken must be TODAY's date (this laptop's calendar): the script
// can't see backups, so you confirm one was taken.

const { randomUUID } = require('node:crypto');
const { checkBalances } = require('../../src/checks/moneyChecks');
const debtLots = require('../../src/services/debtLots');
const { runSupportWork } = require('../../src/sync/runOperation');
const { options, reasonOf, REASON_REQUIRED, localToday, whoRuns, runScript } = require('./common');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The script itself (dependencies passed in so tests can run it). Returns the
// exit code: 0 consistent (or repaired), 1 refused or still inconsistent.
async function rebuildBalances({ argv, models, sequelize, now = new Date(), user = whoRuns(), print }) {
  const opts = options(argv);
  const reason = reasonOf(opts);
  if (!reason) { print(REASON_REQUIRED); return 1; }
  const refuse = (why) => { print(`Refused: ${why} Nothing was changed.`); return 1; };

  const businessId = typeof opts.business === 'string' ? opts.business.trim().toLowerCase() : '';
  if (!UUID.test(businessId)) return refuse('--business <id> is required.');
  if (opts['backup-taken'] !== localToday(now)) return refuse(`--backup-taken must be today's date (${localToday(now)}): take a database backup first.`);
  const business = await models.Business.findOne({ where: { id: businessId } });
  if (!business) return refuse('there is no such business.');
  if (business.isPractice) return refuse('that is a practice shop: reset it instead.');

  // 1. Which customers differ (read only).
  const customerIds = [...new Set((await checkBalances(sequelize, { businessId })).map((p) => p.customerId))];
  if (customerIds.length === 0) { print('check:balances found nothing wrong in this business. Nothing was changed.'); return 0; }
  print(`${customerIds.length} customer(s) to rebuild.`);

  // 2. One customer at a time, each in its own transaction under its lock.
  for (const customerId of customerIds) {
    const outcome = await runSupportWork(models, { business, now }, async (ctx) => {
      const [before] = await ctx.lock('customer', 'Customer', { id: customerId });
      if (!before) return null; // can't happen: customers are never deleted
      const after = await debtLots.rebuildFull(ctx.models, ctx.transaction, { businessId, customerId, timeZone: business.timezone });
      if (after.changed) ctx.stamp('Customer', { id: customerId });
      const iso = (t) => (t ? new Date(t).toISOString() : null);
      await ctx.models.SupportAction.create({
        id: randomUUID(), action: 'rebuild_balance', businessId, userId: null, performedBy: user, reason,
        details: {
          customerId,
          balanceBeforeMinor: Number(before.balanceMinor), balanceAfterMinor: after.balanceMinor,
          oldestUnpaidBefore: iso(before.oldestUnpaidAt), oldestUnpaidAfter: iso(after.oldestUnpaidAt),
          balanceChanged: after.changed,
        },
        createdAt: now,
      }, { transaction: ctx.transaction });
      return after;
    });
    print(`  ${customerId}: ${outcome?.changed ? 'balance corrected' : 'worked-out rows corrected (balance was right)'}`);
  }

  // 3. Check again.
  const left = await checkBalances(sequelize, { businessId });
  if (left.length === 0) { print('Done: check:balances now finds nothing wrong in this business. Logged in SupportAction.'); return 0; }
  print(`Still ${left.length} problem(s) after the rebuild: don't run it again; look into them (the rebuild is logged in SupportAction).`);
  return 1;
}

if (require.main === module) runScript(rebuildBalances);

module.exports = { rebuildBalances };
