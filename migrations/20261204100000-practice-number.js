// BE16 (owner's decision, 4 Dec 2026): a practice shop's number. Every reset
// adds 1. A phone sends the number it knows with each sync of the practice
// shop; an old number is answered 409 PRACTICE_RESET, so a phone that was
// offline during a reset can't put old practice records into the fresh shop.
// Means nothing for a real business (never sent to phones).

// Adds the column.
async function up(queryInterface) {
  await queryInterface.sequelize.query('ALTER TABLE Business ADD COLUMN practiceNumber INT UNSIGNED NOT NULL DEFAULT 1 AFTER practiceForBusinessId');
}

// Removes it again (development only; production goes forward).
async function down(queryInterface) {
  await queryInterface.sequelize.query('ALTER TABLE Business DROP COLUMN practiceNumber');
}

module.exports = { up, down };
