// BE10 (owner's decision, 25 Nov 2026): goods that went OUT in an exchange
// can be returned later. An item coming back now names EITHER its sale line
// (originalSaleItemId) OR the exchange's going-out item it was
// (originalCorrectionItemId), never both; an item going out names neither.
// A new migration (the corrections one may already be on production).

// Adds the column, its link, and the rule that exactly one is named.
async function up(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run(`ALTER TABLE CorrectionItem
    ADD COLUMN originalCorrectionItemId CHAR(36) NULL AFTER originalSaleItemId,
    ADD KEY ix_correction_item_exchange_line (businessId, originalCorrectionItemId),
    ADD CONSTRAINT fk_correction_item_exchange_line FOREIGN KEY (businessId, originalCorrectionItemId) REFERENCES CorrectionItem (businessId, id),
    DROP CHECK ck_correction_item_in`);
  await run(`ALTER TABLE CorrectionItem ADD CONSTRAINT ck_correction_item_origin CHECK (
    (direction = 'in' AND \`condition\` IS NOT NULL AND ((originalSaleItemId IS NULL) <> (originalCorrectionItemId IS NULL)))
    OR (direction = 'out' AND \`condition\` IS NULL AND originalSaleItemId IS NULL AND originalCorrectionItemId IS NULL))`);
}

// Puts the earlier rule back (development only; production goes forward).
async function down(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run(`ALTER TABLE CorrectionItem DROP CHECK ck_correction_item_origin,
    DROP FOREIGN KEY fk_correction_item_exchange_line, DROP KEY ix_correction_item_exchange_line, DROP COLUMN originalCorrectionItemId`);
  await run(`ALTER TABLE CorrectionItem ADD CONSTRAINT ck_correction_item_in CHECK ((direction = 'in') = (originalSaleItemId IS NOT NULL) AND (direction = 'in') = (\`condition\` IS NOT NULL))`);
}

module.exports = { up, down };
