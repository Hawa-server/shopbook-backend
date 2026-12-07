// BE11: expenses and their categories (Epic 6b).
//
// - ExpenseCategory: an EDITABLE record (last change received wins, with
//   history in ChangeLog), like products and customers. Never deleted:
//   hidden with isActive. Same-name categories are allowed (a warning).
// - Expense: a PERMANENT record (never changed or deleted). A wrong one is
//   fixed with a REVERSAL: an expense with correctsExpenseId and a reason,
//   in full, once only (unique key), never of a reversal (code). Amounts
//   are always positive; reports subtract reversals.
//   businessDate is the business day it counts on, set by the server: the
//   optional spentOn date (AC9), else the day of recordedAt in the
//   business's time zone (a reversal counts on its own day).

// Creates the two tables.
async function up(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run(`
    CREATE TABLE ExpenseCategory (
      id CHAR(36) NOT NULL,
      businessId CHAR(36) NOT NULL,
      name VARCHAR(60) NOT NULL,
      nameNormalized VARCHAR(60) NOT NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      version INT UNSIGNED NOT NULL DEFAULT 1,
      createdBy CHAR(36) NOT NULL,
      updatedBy CHAR(36) NULL,
      serverSeq BIGINT UNSIGNED NULL,
      createdAt DATETIME(3) NOT NULL,
      updatedAt DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_expensecategory_business_id (businessId, id),
      UNIQUE KEY uq_expensecategory_seq (businessId, serverSeq),
      KEY ix_expensecategory_name (businessId, nameNormalized),
      CONSTRAINT fk_expensecategory_business FOREIGN KEY (businessId) REFERENCES Business (id),
      CONSTRAINT fk_expensecategory_created_by FOREIGN KEY (businessId, createdBy) REFERENCES Membership (businessId, userId),
      CONSTRAINT fk_expensecategory_updated_by FOREIGN KEY (businessId, updatedBy) REFERENCES Membership (businessId, userId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);
  await run(`
    CREATE TABLE Expense (
      id CHAR(36) NOT NULL,
      businessId CHAR(36) NOT NULL,
      locationId CHAR(36) NOT NULL,
      deviceId CHAR(36) NOT NULL,
      categoryId CHAR(36) NULL,
      description VARCHAR(200) NULL,
      amountMinor BIGINT NOT NULL,
      method VARCHAR(30) NOT NULL,
      spentOn DATE NULL,
      businessDate DATE NOT NULL,
      correctsExpenseId CHAR(36) NULL,
      correctionReason VARCHAR(200) NULL,
      flags JSON NOT NULL,
      recordedBy CHAR(36) NOT NULL,
      recordedAt DATETIME(3) NOT NULL,
      receivedAt DATETIME(3) NOT NULL,
      serverSeq BIGINT UNSIGNED NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_expense_business_id (businessId, id),
      UNIQUE KEY uq_expense_reversal (businessId, correctsExpenseId),
      UNIQUE KEY uq_expense_seq (businessId, serverSeq),
      KEY ix_expense_day (businessId, businessDate),
      CONSTRAINT fk_expense_location FOREIGN KEY (businessId, locationId) REFERENCES Location (businessId, id),
      CONSTRAINT fk_expense_device FOREIGN KEY (businessId, deviceId) REFERENCES Device (businessId, id),
      CONSTRAINT fk_expense_category FOREIGN KEY (businessId, categoryId) REFERENCES ExpenseCategory (businessId, id),
      CONSTRAINT fk_expense_original FOREIGN KEY (businessId, correctsExpenseId) REFERENCES Expense (businessId, id),
      CONSTRAINT fk_expense_recorded_by FOREIGN KEY (businessId, recordedBy) REFERENCES Membership (businessId, userId),
      CONSTRAINT ck_expense_amount CHECK (amountMinor > 0),
      CONSTRAINT ck_expense_reason CHECK ((correctsExpenseId IS NULL) = (correctionReason IS NULL)),
      CONSTRAINT ck_expense_what CHECK (categoryId IS NOT NULL OR description IS NOT NULL)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);
}

// Drops them again (development only; production goes forward).
async function down(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run('DROP TABLE Expense');
  await run('DROP TABLE ExpenseCategory');
}

module.exports = { up, down };
