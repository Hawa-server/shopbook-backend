// BE12: closing the day (Epic 6, AC7–AC11).
//
// - DayClose: a PERMANENT record (never changed or deleted). One close per
//   shop and business day is IN EFFECT: the latest. A wrong close is fixed
//   by closing the same day again (closeNumber 2, 3…, replacesDayCloseId =
//   the close it replaces, with a reason). closeNumber is given by the
//   server under a lock (the shop's Location row), so it's unique per
//   business, shop and day (owner's decision, 30 Nov 2026). Two phones that
//   close the same day offline both keep their count: the second one the
//   server receives becomes the later close and is flagged closedTwice, so
//   two closes may name the same replaced close (no unique key on it).
//   startingCashMinor: the optional "Change I started with" (cash only).
// - DayCloseLine: one per payment method counted: the amount the phone
//   EXPECTED when the person closed (like a stock count's baseline) and the
//   amount COUNTED. A difference needs a reason (and "other" a note).

// Creates the two tables.
async function up(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run(`
    CREATE TABLE DayClose (
      id CHAR(36) NOT NULL,
      businessId CHAR(36) NOT NULL,
      locationId CHAR(36) NOT NULL,
      deviceId CHAR(36) NOT NULL,
      businessDate DATE NOT NULL,
      closeNumber INT UNSIGNED NOT NULL,
      replacesDayCloseId CHAR(36) NULL,
      replaceReason VARCHAR(200) NULL,
      startingCashMinor BIGINT NULL,
      notes VARCHAR(200) NULL,
      flags JSON NOT NULL,
      closedBy CHAR(36) NOT NULL,
      recordedAt DATETIME(3) NOT NULL,
      receivedAt DATETIME(3) NOT NULL,
      serverSeq BIGINT UNSIGNED NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_dayclose_business_id (businessId, id),
      UNIQUE KEY uq_dayclose_number (businessId, locationId, businessDate, closeNumber),
      UNIQUE KEY uq_dayclose_seq (businessId, serverSeq),
      KEY ix_dayclose_day (businessId, businessDate),
      CONSTRAINT fk_dayclose_location FOREIGN KEY (businessId, locationId) REFERENCES Location (businessId, id),
      CONSTRAINT fk_dayclose_device FOREIGN KEY (businessId, deviceId) REFERENCES Device (businessId, id),
      CONSTRAINT fk_dayclose_replaces FOREIGN KEY (businessId, replacesDayCloseId) REFERENCES DayClose (businessId, id),
      CONSTRAINT fk_dayclose_closed_by FOREIGN KEY (businessId, closedBy) REFERENCES Membership (businessId, userId),
      CONSTRAINT ck_dayclose_number CHECK (closeNumber >= 1),
      CONSTRAINT ck_dayclose_first CHECK ((closeNumber = 1) = (replacesDayCloseId IS NULL)),
      CONSTRAINT ck_dayclose_reason CHECK (replaceReason IS NULL OR replacesDayCloseId IS NOT NULL),
      CONSTRAINT ck_dayclose_float CHECK (startingCashMinor IS NULL OR startingCashMinor >= 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);
  await run(`
    CREATE TABLE DayCloseLine (
      id CHAR(36) NOT NULL,
      businessId CHAR(36) NOT NULL,
      dayCloseId CHAR(36) NOT NULL,
      method VARCHAR(30) NOT NULL,
      expectedMinor BIGINT NOT NULL,
      countedMinor BIGINT NOT NULL,
      differenceReason ENUM('wrong_change', 'expense_not_recorded', 'counted_wrong', 'unknown', 'other') NULL,
      differenceNote VARCHAR(200) NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_daycloseline_business_id (businessId, id),
      UNIQUE KEY uq_daycloseline_method (dayCloseId, method),
      CONSTRAINT fk_daycloseline_close FOREIGN KEY (businessId, dayCloseId) REFERENCES DayClose (businessId, id),
      CONSTRAINT ck_daycloseline_counted CHECK (countedMinor >= 0),
      CONSTRAINT ck_daycloseline_reason CHECK ((countedMinor = expectedMinor) = (differenceReason IS NULL)),
      CONSTRAINT ck_daycloseline_other CHECK (differenceReason IS NULL OR differenceReason <> 'other' OR differenceNote IS NOT NULL)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);
}

// Drops them again (development only; production goes forward).
async function down(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run('DROP TABLE DayCloseLine');
  await run('DROP TABLE DayClose');
}

module.exports = { up, down };
