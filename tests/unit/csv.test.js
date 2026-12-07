// The CSV helper (src/lib/csv.js, BE15): the formula guard on typed text,
// quoting, numbers written as they are, money from minor units with integers
// only, and half-yard quantities.

const csv = require('../../src/lib/csv');

test.each([
  ['=SUM(A1)', "'=SUM(A1)"],
  ['=HYPERLINK("http://evil.example","Click")', '"\'=HYPERLINK(""http://evil.example"",""Click"")"'],
  ['+233245551234', "'+233245551234"],
  ['-5', "'-5"],
  ['@cmd', "'@cmd"],
  ['\tTab', "'\tTab"],
  ['\rReturn', "\"'\rReturn\""],
  ['Ama Mensah', 'Ama Mensah'],
  ['a,b', '"a,b"'],
  ['say "hi"', '"say ""hi"""'],
  [' spaced ', '" spaced "'],
  ['line\nbreak', '"line\nbreak"'],
  ['', ''],
  [null, ''],
])('text(%j) → %j', (input, expected) => {
  expect(csv.text(input)).toBe(expected);
});

test('numbers are written as they are (a negative reversal stays a number), and only numbers', () => {
  expect(csv.number('-50.00')).toBe('-50.00');
  expect(csv.number('2.5')).toBe('2.5');
  expect(csv.number(null)).toBe('');
  expect(() => csv.number('=1+1')).toThrow('not a number');
});

test('money from minor units, with the currency\'s decimals, in integers', () => {
  expect([csv.money(12000, 2), csv.money(7, 2), csv.money(-5000, 2), csv.money(0, 2), csv.money(500, 0), csv.money(1234, 3)])
    .toEqual(['120.00', '0.07', '-50.00', '0.00', '500', '1.234']);
  expect(csv.money(1000000000000000, 2)).toBe('10000000000000.00');
  expect(csv.money(null, 2)).toBeNull();
});

test('quantities in the product\'s unit (half yards exact)', () => {
  expect([csv.quantity(5, 2), csv.quantity(-1, 2), csv.quantity(4, 2), csv.quantity(7, 1)]).toEqual(['2.5', '-0.5', '2', '7']);
});

test('a line ends with \\r\\n, and a file starts with the byte-order mark', () => {
  expect(csv.line(['a', 'b'])).toBe('a,b\r\n');
  expect(csv.BOM).toBe('﻿');
});
