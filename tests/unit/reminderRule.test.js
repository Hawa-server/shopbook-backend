// The shared reminder rule (src/services/reminderRule.js) against the shared
// fixtures (tests/fixtures/reminder-rule.json). The phone app runs the SAME
// fixtures against its own copy of the rule (it builds "Remind today"
// offline); docs/api.md shows them, and the last test keeps api.md's copy
// identical to the file.

const fs = require('node:fs');
const path = require('node:path');
const { reminderStatus } = require('../../src/services/reminderRule');
const fixtures = require('../fixtures/reminder-rule.json');

describe.each(fixtures.cases)('$name', (c) => {
  test('due, days owed and the latest reminder', () => {
    const got = reminderStatus(c.customer, c.reminders, c.now, c.timeZone);
    expect({ due: got.due, daysOwed: got.daysOwed, lastRemindedAt: got.lastRemindedAt }).toEqual(c.expect);
  });
  test("the answer doesn't depend on the order of the reminders", () => {
    expect(reminderStatus(c.customer, [...c.reminders].reverse(), c.now, c.timeZone).due).toBe(c.expect.due);
  });
});

test('docs/api.md shows exactly these fixtures', () => {
  const api = fs.readFileSync(path.join(__dirname, '../../docs/api.md'), 'utf8');
  const block = /<!-- reminder-rule-fixtures:start -->\s*```json\n([\s\S]*?)\n```\s*<!-- reminder-rule-fixtures:end -->/.exec(api);
  expect(block).not.toBeNull();
  expect(JSON.parse(block[1])).toEqual(fixtures);
});
