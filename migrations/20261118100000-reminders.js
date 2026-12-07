// BE13: reminders (Epic 5).
//
// - CustomerReminder: one row each time the owner or a manager TAPPED SEND
//   on a reminder (the app can't confirm WhatsApp or SMS delivery). Insert
//   only, never changed; not a money record, so it never touches balances.
//   The reminder rule uses the latest one per customer ("no reminder in the
//   last 7 days"). Pulled by the owner and managers only.
// - Customer.remindersPausedUntil (Epic 5 AC8): a business date; the
//   customer isn't due a reminder before it (an agreed payment plan). Set
//   with customer.upsert by the owner or a manager.

// Creates the table and the column.
async function up(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run(`
    CREATE TABLE CustomerReminder (
      id CHAR(36) NOT NULL,
      businessId CHAR(36) NOT NULL,
      customerId CHAR(36) NOT NULL,
      deviceId CHAR(36) NOT NULL,
      channel ENUM('whatsapp', 'sms') NOT NULL,
      flags JSON NOT NULL,
      recordedBy CHAR(36) NOT NULL,
      recordedAt DATETIME(3) NOT NULL,
      receivedAt DATETIME(3) NOT NULL,
      serverSeq BIGINT UNSIGNED NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_reminder_business_id (businessId, id),
      UNIQUE KEY uq_customerreminder_seq (businessId, serverSeq),
      KEY ix_reminder_customer (businessId, customerId, recordedAt),
      CONSTRAINT fk_reminder_customer FOREIGN KEY (businessId, customerId) REFERENCES Customer (businessId, id),
      CONSTRAINT fk_reminder_device FOREIGN KEY (businessId, deviceId) REFERENCES Device (businessId, id),
      CONSTRAINT fk_reminder_recorded_by FOREIGN KEY (businessId, recordedBy) REFERENCES Membership (businessId, userId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);
  await run('ALTER TABLE Customer ADD COLUMN remindersPausedUntil DATE NULL AFTER oldestUnpaidAt');
}

// Removes them again (development only; production goes forward).
async function down(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run('ALTER TABLE Customer DROP COLUMN remindersPausedUntil');
  await run('DROP TABLE CustomerReminder');
}

module.exports = { up, down };
