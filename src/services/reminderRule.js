// The reminder rule (BE13, Epic 5): is a customer due a reminder today?
// ONE rule, two places: the phone builds its "Remind today" list with it
// from the rows it pulled (so the list works offline), and the server uses
// the very same rule for GET /api/reports/reminders (a check). Both are
// tested against the same fixtures (tests/fixtures/reminder-rule.json,
// shown in docs/api.md), as with the stock rule.
//
// Days are BUSINESS days: dates in the business's own time zone
// (Business.timezone), never UTC and never 24-hour periods, so "7 days"
// means the same on every phone and on the server.
//
// A customer is due when ALL of these hold:
//   1. they still owe:                    balanceMinor > 0
//   2. the oldest unpaid debt is 7+ days old: daysOwed >= 7, where daysOwed
//      = business days from the date of oldestUnpaidAt to today
//   3. no reminder in the last 7 days:    no reminder, or 7+ business days
//      from the date of the LATEST reminder's recordedAt to today
//   4. not paused:                        no remindersPausedUntil, or today
//      is on or after that date (paused "until 5 Dec" = back on 5 Dec)

const { dateIn } = require('../lib/time');

const DAYS_BEFORE_FIRST = 7;
const DAYS_BETWEEN = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

// Whole days from business date `from` to business date `to` (YYYY-MM-DD).
function daysBetween(from, to) {
  const ms = (d) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((ms(to) - ms(from)) / DAY_MS);
}

// The latest of some ISO times (or null when there are none).
function latest(times) {
  let best = null;
  for (const t of times) if (t && (best === null || Date.parse(t) > Date.parse(best))) best = t;
  return best;
}

// Works out the rule for one customer. `customer`: { balanceMinor,
// oldestUnpaidAt (ISO or null), remindersPausedUntil (YYYY-MM-DD or null) };
// `reminderTimes`: the recordedAt of every reminder recorded for them (any
// order); `now`: an ISO time or milliseconds; `timeZone`: the business's.
// Returns { due, today, daysOwed, lastRemindedAt, daysSinceReminder }.
function reminderStatus(customer, reminderTimes, now, timeZone) {
  const today = dateIn(timeZone, typeof now === 'number' ? now : Date.parse(now));
  const daysOwed = customer.oldestUnpaidAt ? daysBetween(dateIn(timeZone, Date.parse(customer.oldestUnpaidAt)), today) : null;
  const lastRemindedAt = latest(reminderTimes);
  const daysSinceReminder = lastRemindedAt ? daysBetween(dateIn(timeZone, Date.parse(lastRemindedAt)), today) : null;
  const paused = Boolean(customer.remindersPausedUntil) && today < customer.remindersPausedUntil;
  const due = Number(customer.balanceMinor) > 0
    && daysOwed !== null && daysOwed >= DAYS_BEFORE_FIRST
    && (daysSinceReminder === null || daysSinceReminder >= DAYS_BETWEEN)
    && !paused;
  return { due, today, daysOwed, lastRemindedAt, daysSinceReminder };
}

module.exports = { reminderStatus, daysBetween, DAYS_BEFORE_FIRST, DAYS_BETWEEN };
