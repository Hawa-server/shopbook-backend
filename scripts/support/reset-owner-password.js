// Support script (BE17, Epic 0 AC35, Decision F-18): the LAST resort when an
// owner is locked out and can't use the reset link (no access to her email).
// Run it ONLY after you've confirmed who she is, in person or by phone.
//
//   npm run support:reset-owner-password -- --business <id> --confirm-phone "<her number>" [--country GH] --reason "<why>"
//
// What it does, in ONE transaction:
// - gives the owner a new temporary password (printed ONCE, here: give it to
//   her in person or read it to her on the phone; it's never stored or logged);
// - sets mustChangePassword, so she chooses her own at her next sign-in;
// - ends ALL her sign-ins on every phone (sessionVersion + 1, like a reset
//   link), and makes any reset link already emailed to her unusable;
// - records it in SupportAction (never the password) and in the business's
//   history (ChangeLog, "password reset by support").
// Refused unless --confirm-phone is the owner's own number: a mistyped
// business ID can never reset someone else. Not for practice shops (their
// owner is the real business's owner).

const { randomUUID } = require('node:crypto');
const { generateTemporaryPassword, hashPassword } = require('../../src/lib/passwords');
const { normalizePhone } = require('../../src/lib/phone');
const { updateUser } = require('../../src/services/users');
const { options, reasonOf, REASON_REQUIRED, whoRuns, runScript } = require('./common');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The script itself (dependencies passed in so tests can run it). Returns the
// exit code: 0 done, 1 refused.
async function resetOwnerPassword({ argv, models, runTransaction, now = new Date(), user = whoRuns(), print }) {
  const opts = options(argv);
  const reason = reasonOf(opts);
  if (!reason) { print(REASON_REQUIRED); return 1; }
  const refuse = (why) => { print(`Refused: ${why} Nothing was changed.`); return 1; };

  const businessId = typeof opts.business === 'string' ? opts.business.trim().toLowerCase() : '';
  if (!UUID.test(businessId)) return refuse('--business <id> is required (the business ID, from support:find).');
  const business = await models.Business.findOne({ where: { id: businessId } });
  if (!business) return refuse('there is no such business.');
  if (business.isPractice) return refuse('that is a practice shop; reset the real business\'s owner instead.');

  const owner = await models.Membership.findOne({
    where: { businessId, role: 'owner', isActive: true }, include: [{ model: models.User, as: 'user' }],
  });
  if (!owner?.user) return refuse('this business has no active owner.');
  const typed = normalizePhone(String(opts['confirm-phone'] ?? ''), typeof opts.country === 'string' ? opts.country.toUpperCase() : business.country);
  if (!typed || typed !== owner.user.phone) return refuse('--confirm-phone is not this business owner\'s phone number.');

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  await runTransaction(async (transaction) => {
    await updateUser(models, transaction, owner.userId, { passwordHash, mustChangePassword: true }, { endOtherSignIns: true });
    // A reset link sent earlier (perhaps to an address she no longer controls) stops working.
    await models.EmailToken.update({ usedAt: now }, { where: { userId: owner.userId, purpose: 'reset_password', usedAt: null }, transaction });
    await models.ChangeLog.create({
      id: randomUUID(), businessId, entity: 'membership', entityId: owner.id, changedBy: null, changedAt: now,
      before: null, after: { event: 'password_reset_by_support' }, // never the password itself
    }, { transaction });
    await models.SupportAction.create({
      id: randomUUID(), action: 'reset_owner_password', businessId, userId: owner.userId, performedBy: user, reason,
      details: { signInsEnded: true, mustChangePassword: true }, createdAt: now,
    }, { transaction });
  });

  print(`Done: ${owner.user.name}, owner of this business, has a new temporary password:`);
  print('');
  print(`    ${temporaryPassword}`);
  print('');
  print('Give it to her in person or read it to her on the phone (it is shown only now and stored nowhere).');
  print('She must choose her own password when she signs in. All her sign-ins on every phone have ended. Logged in SupportAction.');
  return 0;
}

if (require.main === module) runScript(resetOwnerPassword);

module.exports = { resetOwnerPassword };
