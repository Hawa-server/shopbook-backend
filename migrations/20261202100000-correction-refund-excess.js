// BE12 follow-up (owner's request, 30 Nov 2026): a correction flagged
// refundCheck keeps HOW MUCH money went back beyond the rules:
// refundExcessMinor = refund − what was paid for that sale (less earlier
// refunds), as worked out when the correction arrived (≥ 0). 0 for a
// correction that wasn't over (including one flagged only because debt on the
// sale was still owed). NULL for corrections saved before this column: they
// are permanent records, so the column is never filled in afterwards.

// Adds the column and its check.
async function up(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run('ALTER TABLE Correction ADD COLUMN refundExcessMinor BIGINT NULL AFTER refundMethod');
  await run('ALTER TABLE Correction ADD CONSTRAINT ck_correction_refund_excess CHECK (refundExcessMinor IS NULL OR (refundExcessMinor >= 0 AND refundExcessMinor <= refundMinor))');
}

// Removes them again (development only; production goes forward).
async function down(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run('ALTER TABLE Correction DROP CHECK ck_correction_refund_excess');
  await run('ALTER TABLE Correction DROP COLUMN refundExcessMinor');
}

module.exports = { up, down };
