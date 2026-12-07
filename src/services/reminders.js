// "Remind today" on the server (BE13): GET /api/reports/reminders. The phone
// builds the same list OFFLINE from its pulled rows with the same rule
// (src/services/reminderRule.js); this endpoint uses the server's complete,
// up-to-date records, so it's the check (and what a phone that hasn't
// synced lately can compare against). Read only.

const { Op, fn, col } = require('sequelize');
const { reminderStatus } = require('./reminderRule');

// Every customer of the business who is due a reminder today, oldest debt
// first. `s` is scoped() for the business; `now` is milliseconds.
async function remindersDue(s, { business, now }) {
  // Only customers who owe can be due (rule 1), so only they are read.
  const owing = await s.Customer.findAll({
    where: { balanceMinor: { [Op.gt]: 0 }, oldestUnpaidAt: { [Op.ne]: null } },
    attributes: ['id', 'name', 'phone', 'language', 'balanceMinor', 'oldestUnpaidAt', 'remindersPausedUntil'],
    raw: true,
  });
  if (owing.length === 0) return [];
  // The latest reminder of each of them (rule 3 needs only the latest).
  const latest = await s.CustomerReminder.findAll({
    where: { customerId: owing.map((c) => c.id) },
    attributes: ['customerId', [fn('MAX', col('recordedAt')), 'lastRemindedAt']],
    group: ['customerId'],
    raw: true,
  });
  const lastOf = new Map(latest.map((r) => [r.customerId, new Date(r.lastRemindedAt).toISOString()]));

  const due = [];
  for (const c of owing) {
    const customer = { balanceMinor: Number(c.balanceMinor), oldestUnpaidAt: new Date(c.oldestUnpaidAt).toISOString(), remindersPausedUntil: c.remindersPausedUntil ?? null };
    const last = lastOf.get(c.id);
    const status = reminderStatus(customer, last ? [last] : [], now, business.timezone);
    if (!status.due) continue;
    due.push({
      customerId: c.id, name: c.name, phone: c.phone ?? null, language: c.language,
      balanceMinor: customer.balanceMinor, oldestUnpaidAt: customer.oldestUnpaidAt,
      daysOwed: status.daysOwed, lastRemindedAt: status.lastRemindedAt,
    });
  }
  // Oldest debt first; then by name and ID, so the order never changes between calls.
  due.sort((a, b) => b.daysOwed - a.daysOwed || a.name.localeCompare(b.name) || a.customerId.localeCompare(b.customerId));
  return due;
}

module.exports = { remindersDue };
