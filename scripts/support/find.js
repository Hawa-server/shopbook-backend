// Support script (BE17, Epic 0 AC43): finds a person by phone number or
// email and shows the businesses they belong to: each business's status, its
// team (names and roles), how many phones it has and when it last synced.
// Never any customer data, and never other members' phone numbers or emails.
//
//   npm run support:find -- --phone "024 123 4567" [--country GH] --reason "<why>"
//   npm run support:find -- --email ama@example.com --reason "<why>"
//
// It changes nothing, but looking someone up is still recorded in
// SupportAction (who looked, whom, why), so every look at a person's account
// leaves a trace. Practice shops are left out (they mirror the real team).

const { randomUUID } = require('node:crypto');
const { Op } = require('sequelize');
const { normalizePhone } = require('../../src/lib/phone');
const locale = require('../../src/locale');
const { options, reasonOf, REASON_REQUIRED, whoRuns, runScript } = require('./common');

// A time as "2026-12-06 15:04 UTC", or "never".
const when = (t) => (t ? `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'never');

// A member's status in words (the same rule as the team list, GET /api/team).
function statusOf(m) {
  if (m.isActive) return 'active';
  if (!m.removedAt) return 'invited';
  return m.declinedAt ? 'declined' : 'removed';
}

// The script itself (dependencies passed in so tests can run it). Returns the
// exit code: 0 found, 1 refused or not found.
async function find({ argv, models, runTransaction, now = new Date(), user = whoRuns(), print }) {
  const opts = options(argv);
  const reason = reasonOf(opts);
  if (!reason) { print(REASON_REQUIRED); return 1; }
  if (Boolean(opts.phone) === Boolean(opts.email)) { print('Refused: give exactly one of --phone or --email.'); return 1; }

  let where;
  if (opts.phone) {
    const phone = normalizePhone(String(opts.phone), typeof opts.country === 'string' ? opts.country.toUpperCase() : locale.DEFAULT_COUNTRY);
    if (!phone) { print('Refused: that is not a valid mobile number (add --country if it is not a local number of the default country).'); return 1; }
    where = { phone };
  } else {
    where = { email: String(opts.email).trim().toLowerCase() };
  }
  const person = await models.User.findOne({ where });
  if (!person) { print('No account has that phone number or email.'); return 1; }

  const memberships = await models.Membership.findAll({
    where: { userId: person.id },
    include: [{ model: models.Business, as: 'business', where: { isPractice: false }, include: [{ model: models.BusinessSettings, as: 'settings' }] }],
    order: [['createdAt', 'ASC']],
  });

  print(`Person ${person.id}: ${person.name}`);
  print(`  email: ${person.email ? (person.emailConfirmedAt ? 'confirmed' : 'NOT confirmed') : 'none'}; temporary password: ${person.mustChangePassword ? 'yes (hasn\'t chosen their own yet)' : 'no'}; account since ${when(person.createdAt)}`);
  if (memberships.length === 0) print('  Not in any business.');

  for (const m of memberships) {
    const b = m.business;
    print('');
    print(`Business ${b.id}: "${b.settings?.businessName ?? ''}" (${b.status}${b.status === 'closing' ? ` since ${when(b.closeRequestedAt)}` : ''}), ${b.country}, ${b.currency}`);
    print(`  this person: ${m.role}, ${statusOf(m)}`);
    const team = await models.Membership.findAll({
      where: { businessId: b.id }, include: [{ model: models.User, as: 'user', attributes: ['name'], required: false }], order: [['createdAt', 'ASC']],
    });
    print('  team:');
    // An active member by their own name; an invitation by the name the owner typed.
    for (const t of team) print(`    ${t.role.padEnd(9)} ${statusOf(t).padEnd(8)} ${(t.isActive ? t.user?.name : t.invitedName ?? t.user?.name) ?? ''}`);
    const phones = await models.Device.count({ where: { businessId: b.id, isActive: true } });
    const lastSync = await models.Device.max('lastSyncAt', { where: { businessId: b.id } });
    const seenThisWeek = await models.Device.count({ where: { businessId: b.id, isActive: true, lastSeenAt: { [Op.gte]: new Date(now.getTime() - 7 * 24 * 3600 * 1000) } } });
    print(`  phones: ${phones} active (${seenThisWeek} seen in the last 7 days); last sync ${when(lastSync)}`);
  }

  await runTransaction((transaction) => models.SupportAction.create({
    id: randomUUID(), action: 'find', businessId: null, userId: person.id, performedBy: user, reason,
    details: { searchedBy: opts.phone ? 'phone' : 'email', businessIds: memberships.map((m) => m.business.id) }, createdAt: now,
  }, { transaction }));
  return 0;
}

if (require.main === module) runScript(find);

module.exports = { find };
