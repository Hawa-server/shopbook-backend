// The day rule (BE12, Epic 6): a business day's money figures, worked out
// from the day's records. ONE rule, two places: the phone builds Today and
// Close the day with it from the rows it holds (so a manager can close the
// day offline, AC14), and the server uses the very same rule for
// GET /api/reports/day. Both are tested against the same fixtures
// (tests/fixtures/day-rule.json, shown in docs/api.md), as with the stock,
// sale and reminder rules. Pure: no database, integers only.
//
// Which day a record counts on (business days, in the business's time zone):
// - sales, corrections, repayments, debts brought forward, write-offs: the
//   day of recordedAt (a reversal: ITS OWN day, cancelling the original's
//   amount on that day);
// - expenses: their businessDate (spentOn, else the day of recordedAt).
//
// The money each payment method should hold at the end of the day:
//   expected = (cash only) the change the day started with
//            + sale payments + debts collected + extra paid in exchanges
//            − refunds − expenses
// Repayment and expense reversals count against their method on their day.
//
// Profit (owner only; AC3, owner's decision 30 Nov 2026), including credit
// sales not yet paid:
//   sales:        Σ line total − line cost
//   corrections:  value out − value in + no refund
//                 + cost of items back IN STOCK − cost of items going out
//                 (a damaged item's cost doesn't come back: a loss at its price)
//   expenses:     − Σ expenses (reversals add back)
// A line cost is quantityUnits × unitCostMinor ÷ unitScale, rounded like a
// line total (the sale rule). Any missing cost makes profit "incomplete"
// (that line then adds nothing). Write-offs are NOT taken off profit: they
// are their own line ("Not taken off profit above").

const { dateIn } = require('../lib/time');
const { lineTotal } = require('./saleRule');

const n = (v) => Number(v ?? 0);

// A line's cost (or null when there's no cost price).
function lineCost(quantityUnits, unitCostMinor, unitScale) {
  if (unitCostMinor === null || unitCostMinor === undefined) return null;
  return lineTotal(quantityUnits, Number(unitCostMinor), unitScale).lineTotalMinor;
}

// An empty money block for one payment method.
function methodBlock(method) {
  return { method, startingCashMinor: 0, salesMinor: 0, collectedMinor: 0, extraPaidMinor: 0, refundsMinor: 0, expensesMinor: 0, expectedMinor: 0 };
}

// An empty per-person block.
function personBlock(userId) {
  return { userId, salesCount: 0, salesMinor: 0, creditGivenMinor: 0, collectedMinor: 0, refundsMinor: 0, expensesMinor: 0, methods: new Map() };
}

// Works out one business day. `input`: { date (YYYY-MM-DD), timeZone,
// paymentMethods (the business's, in order), startingCashMinor (or null),
// sales, corrections, repayments, expenses, openingDebts, debtWriteOffs }
// (see docs/api.md, "The day rule", for each row's fields). Rows of other
// days are ignored, so the phone may pass everything it holds.
function daySummary(input) {
  const onDay = (recordedAt) => dateIn(input.timeZone, Date.parse(recordedAt)) === input.date;
  const methods = new Map((input.paymentMethods ?? []).map((m) => [m, methodBlock(m)]));
  const people = new Map();
  const method = (m) => { if (!methods.has(m)) methods.set(m, methodBlock(m)); return methods.get(m); };
  const person = (userId) => { if (!people.has(userId)) people.set(userId, personBlock(userId)); return people.get(userId); };
  const personMoney = (userId, m, inMinor, outMinor) => {
    const p = person(userId);
    if (!p.methods.has(m)) p.methods.set(m, { method: m, inMinor: 0, outMinor: 0 });
    const block = p.methods.get(m);
    block.inMinor += inMinor;
    block.outMinor += outMinor;
  };
  const day = {
    date: input.date, salesCount: 0, salesMinor: 0, creditGivenMinor: 0, collectedMinor: 0, refundsMinor: 0,
    expensesMinor: 0, broughtForwardMinor: 0, writtenOffMinor: 0,
  };
  const profit = { salesProfitMinor: 0, correctionsMinor: 0, expensesMinor: 0, profitMinor: 0, incomplete: false };

  for (const sale of input.sales ?? []) {
    if (!onDay(sale.recordedAt)) continue;
    const p = person(sale.recordedBy);
    day.salesCount += 1; p.salesCount += 1;
    day.salesMinor += n(sale.subtotalMinor); p.salesMinor += n(sale.subtotalMinor);
    day.creditGivenMinor += n(sale.creditMinor); p.creditGivenMinor += n(sale.creditMinor);
    for (const pay of sale.payments ?? []) {
      method(pay.method).salesMinor += n(pay.amountMinor);
      personMoney(sale.recordedBy, pay.method, n(pay.amountMinor), 0);
    }
    for (const item of sale.items ?? []) {
      const cost = lineCost(item.quantityUnits, item.unitCostMinor, item.unitScale);
      if (cost === null) profit.incomplete = true;
      else profit.salesProfitMinor += n(item.lineTotalMinor) - cost;
    }
  }

  for (const c of input.corrections ?? []) {
    if (!onDay(c.recordedAt)) continue;
    const p = person(c.recordedBy);
    if (n(c.refundMinor) > 0) {
      day.refundsMinor += n(c.refundMinor); p.refundsMinor += n(c.refundMinor);
      method(c.refundMethod).refundsMinor += n(c.refundMinor);
      personMoney(c.recordedBy, c.refundMethod, 0, n(c.refundMinor));
    }
    if (n(c.extraPaidMinor) > 0) {
      method(c.extraPaidMethod).extraPaidMinor += n(c.extraPaidMinor);
      personMoney(c.recordedBy, c.extraPaidMethod, n(c.extraPaidMinor), 0);
    }
    day.creditGivenMinor += n(c.extraCreditMinor); p.creditGivenMinor += n(c.extraCreditMinor);
    let value = n(c.valueOutMinor) - n(c.valueInMinor) + n(c.noRefundMinor);
    for (const item of c.items ?? []) {
      if (item.direction === 'in' && item.condition !== 'restock') continue; // damaged: its cost doesn't come back
      const cost = lineCost(item.quantityUnits, item.unitCostMinor, item.unitScale);
      if (cost === null) { profit.incomplete = true; continue; }
      value += item.direction === 'in' ? cost : -cost;
    }
    profit.correctionsMinor += value;
  }

  for (const r of input.repayments ?? []) {
    if (!onDay(r.recordedAt)) continue;
    const signed = r.correctsRepaymentId ? -n(r.amountMinor) : n(r.amountMinor);
    day.collectedMinor += signed; person(r.recordedBy).collectedMinor += signed;
    method(r.method).collectedMinor += signed;
    personMoney(r.recordedBy, r.method, signed, 0);
  }

  for (const e of input.expenses ?? []) {
    if (e.businessDate !== input.date) continue;
    const signed = e.correctsExpenseId ? -n(e.amountMinor) : n(e.amountMinor);
    day.expensesMinor += signed; person(e.recordedBy).expensesMinor += signed;
    method(e.method).expensesMinor += signed;
    personMoney(e.recordedBy, e.method, 0, signed);
  }

  for (const d of input.openingDebts ?? []) {
    if (onDay(d.recordedAt)) day.broughtForwardMinor += d.correctsOpeningDebtId ? -n(d.amountMinor) : n(d.amountMinor);
  }
  for (const w of input.debtWriteOffs ?? []) {
    if (onDay(w.recordedAt)) day.writtenOffMinor += w.correctsDebtWriteOffId ? -n(w.amountMinor) : n(w.amountMinor);
  }

  // Expected per method; the change the day started with is cash only.
  if (input.startingCashMinor !== null && input.startingCashMinor !== undefined) method('cash').startingCashMinor = n(input.startingCashMinor);
  for (const m of methods.values()) {
    m.expectedMinor = m.startingCashMinor + m.salesMinor + m.collectedMinor + m.extraPaidMinor - m.refundsMinor - m.expensesMinor;
  }
  profit.expensesMinor = day.expensesMinor;
  profit.profitMinor = profit.salesProfitMinor + profit.correctionsMinor - profit.expensesMinor;

  // Methods: the business's own first (in its order), then any other that
  // appears (one switched off since), alphabetically. People by userId.
  const known = input.paymentMethods ?? [];
  const order = (a, b) => {
    const ia = known.indexOf(a.method); const ib = known.indexOf(b.method);
    if (ia !== -1 || ib !== -1) return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib);
    return a.method < b.method ? -1 : 1;
  };
  const byPerson = [...people.values()].sort((a, b) => (a.userId < b.userId ? -1 : 1)).map((p) => ({
    ...p, methods: [...p.methods.values()].sort(order),
  }));
  return { ...day, methods: [...methods.values()].sort(order), byPerson, profit };
}

module.exports = { daySummary, lineCost };
