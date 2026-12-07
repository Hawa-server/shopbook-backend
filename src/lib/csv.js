// The CSV helper (BE15), written in the project (no library), for the
// owner's "Download my records" files. Every file:
// - starts with a UTF-8 byte-order mark, so Excel reads "₵" and names with
//   accents correctly instead of guessing an old code page;
// - ends each line with \r\n (what Excel expects);
// - quotes a cell that contains a comma, a quote, a line break or spaces at
//   either end (a quote inside is written twice).
//
// Two kinds of cell, and the difference matters for safety:
// - TEXT (names, notes, descriptions: anything a person typed): if it starts
//   with = + - @, a tab or a carriage return, a ' is put in front, so Excel
//   shows "=SUM(A1)" as text instead of running it as a formula (a customer
//   named "=HYPERLINK(…)" can't attack the owner's computer);
// - NUMBER (amounts and quantities the server worked out): written as plain
//   digits, never prefixed, so a reversal's "-50.00" stays a number Excel can add.

const BOM = '﻿';
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]|^\s|\s$/;

// A text cell: '' for null; ' added before a formula-looking start; quoted when needed.
function text(value) {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return NEEDS_QUOTES.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// A number cell the server produced: written exactly as given ('' for null).
// Refuses anything that isn't a plain decimal number, so text can never slip
// in through it.
function number(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`csv.number: not a number: ${s}`);
  return s;
}

// Whole minor units as a decimal string with the currency's decimals, using
// integers only (12000 with 2 decimals → "120.00"; -5000 → "-50.00").
function money(minor, minorUnits) {
  if (minor === null || minor === undefined) return null;
  const value = BigInt(minor);
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(minorUnits + 1, '0');
  const whole = minorUnits > 0 ? digits.slice(0, -minorUnits) : digits;
  const part = minorUnits > 0 ? `.${digits.slice(-minorUnits)}` : '';
  return `${negative ? '-' : ''}${whole}${part}`;
}

// A quantity in units as a number in the product's own unit (5 half yards →
// "2.5"). Halves are exact in JavaScript numbers, so this never rounds.
function quantity(units, unitScale) {
  if (units === null || units === undefined) return null;
  return String(units / unitScale);
}

// One line of cells already made with text() or number().
const line = (cells) => `${cells.join(',')}\r\n`;

module.exports = { BOM, text, number, money, quantity, line };
