// The shared day rule (src/services/dayRule.js) against the shared fixtures
// (tests/fixtures/day-rule.json), whose figures were worked out by hand.
// The phone app runs the SAME fixtures against its own copy of the rule (it
// builds Today and Close the day offline); docs/api.md shows them, and the
// last test keeps api.md's copy identical to the file.

const fs = require('node:fs');
const path = require('node:path');
const { daySummary } = require('../../src/services/dayRule');
const fixtures = require('../fixtures/day-rule.json');

// The same input with every list in reverse order.
function reversed(input) {
  const out = { ...input };
  for (const key of ['sales', 'corrections', 'repayments', 'expenses', 'openingDebts', 'debtWriteOffs']) out[key] = [...(input[key] ?? [])].reverse();
  return out;
}

describe.each(fixtures.cases)('$name', (c) => {
  test('the figures', () => {
    expect(daySummary(c.input)).toEqual(c.expect);
  });
  test("the answer doesn't depend on the order of the records", () => {
    expect(daySummary(reversed(c.input))).toEqual(c.expect);
  });
});

test('docs/api.md shows exactly these fixtures', () => {
  const api = fs.readFileSync(path.join(__dirname, '../../docs/api.md'), 'utf8');
  const block = /<!-- day-rule-fixtures:start -->\s*```json\n([\s\S]*?)\n```\s*<!-- day-rule-fixtures:end -->/.exec(api);
  expect(block).not.toBeNull();
  expect(JSON.parse(block[1])).toEqual(fixtures);
});
