// BE15 (owner's decision, 1 Dec 2026): the support log, started here for the
// purge script (BE17 adds the other support tools). Every change a support
// script makes is written here: what it did, to which business, who ran it
// (the laptop's user name), why, and when. Insert only, never changed.
//
// Not a business table on purpose: it must OUTLIVE the business it describes
// (a purged business's rows are all gone, but the record that it was purged
// stays). So businessId and userId (the person a tool acted on, e.g. an
// owner's password reset in BE17) are plain columns with no foreign key.

// Creates the table.
async function up(queryInterface) {
  await queryInterface.sequelize.query(`
    CREATE TABLE SupportAction (
      id CHAR(36) NOT NULL,
      action VARCHAR(40) NOT NULL,
      businessId CHAR(36) NULL,
      userId CHAR(36) NULL,
      performedBy VARCHAR(80) NOT NULL,
      reason VARCHAR(200) NOT NULL,
      details JSON NOT NULL,
      createdAt DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      KEY ix_supportaction_business (businessId, createdAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);
}

// Drops it again (development only; production goes forward).
async function down(queryInterface) {
  await queryInterface.sequelize.query('DROP TABLE SupportAction');
}

module.exports = { up, down };
