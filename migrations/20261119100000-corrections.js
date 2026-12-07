// BE10: corrections (returns now, exchanges in Part B). PERMANENT records.
//
// - Correction: one return or exchange of ONE original sale, with its own
//   receipt number (the shared ReceiptNumber registry). The settlement
//   columns must add up exactly (CHECK below): what comes back, net of what
//   goes out, is split into debt reduced, money back, kept as credit and no
//   refund; what an exchange costs more is paid now or on credit.
//   originalSaleRecordedBy is copied from the sale so an associate's pull can
//   include corrections of their OWN sales (owner's decision, 19 Nov 2026).
// - CorrectionItem: each item coming back (`in`, pointing at its exact sale
//   line) or going out (`out`, Part B), with copies of its name, size and
//   unit like a sale line, and its value worked out by the server.
// - StockMovement.correctionId (the column has existed since BE7, unused):
//   now a real link to the correction a return_in / exchange_in /
//   exchange_out movement (or a damaged return's removal) belongs to.
//
// Created whole now (exchange columns included), so Part B needs no migration.

// Creates the tables and the link from stock movements.
async function up(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run(`
    CREATE TABLE Correction (
      id CHAR(36) NOT NULL,
      businessId CHAR(36) NOT NULL,
      locationId CHAR(36) NOT NULL,
      deviceId CHAR(36) NOT NULL,
      receiptNumber VARCHAR(20) NOT NULL,
      originalSaleId CHAR(36) NOT NULL,
      originalSaleRecordedBy CHAR(36) NOT NULL,
      customerId CHAR(36) NULL,
      type ENUM('return', 'exchange') NOT NULL,
      reason ENUM('wrong_size', 'wrong_item', 'faulty', 'changed_mind', 'seller_mistake', 'other') NOT NULL,
      note VARCHAR(200) NULL,
      valueInMinor BIGINT NOT NULL,
      valueOutMinor BIGINT NOT NULL DEFAULT 0,
      debtReducedMinor BIGINT NOT NULL DEFAULT 0,
      refundMinor BIGINT NOT NULL DEFAULT 0,
      refundMethod VARCHAR(30) NULL,
      keptAsCreditMinor BIGINT NOT NULL DEFAULT 0,
      noRefundMinor BIGINT NOT NULL DEFAULT 0,
      extraPaidMinor BIGINT NOT NULL DEFAULT 0,
      extraPaidMethod VARCHAR(30) NULL,
      extraCreditMinor BIGINT NOT NULL DEFAULT 0,
      flags JSON NOT NULL,
      recordedBy CHAR(36) NOT NULL,
      recordedAt DATETIME(3) NOT NULL,
      receivedAt DATETIME(3) NOT NULL,
      serverSeq BIGINT UNSIGNED NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_correction_business_id (businessId, id),
      UNIQUE KEY uq_correction_receipt (businessId, receiptNumber),
      UNIQUE KEY uq_correction_seq (businessId, serverSeq),
      KEY ix_correction_sale (businessId, originalSaleId),
      KEY ix_correction_customer (businessId, customerId),
      CONSTRAINT fk_correction_location FOREIGN KEY (businessId, locationId) REFERENCES Location (businessId, id),
      CONSTRAINT fk_correction_device FOREIGN KEY (businessId, deviceId) REFERENCES Device (businessId, id),
      CONSTRAINT fk_correction_sale FOREIGN KEY (businessId, originalSaleId) REFERENCES Sale (businessId, id),
      CONSTRAINT fk_correction_sale_by FOREIGN KEY (businessId, originalSaleRecordedBy) REFERENCES Membership (businessId, userId),
      CONSTRAINT fk_correction_customer FOREIGN KEY (businessId, customerId) REFERENCES Customer (businessId, id),
      CONSTRAINT fk_correction_recorded_by FOREIGN KEY (businessId, recordedBy) REFERENCES Membership (businessId, userId),
      CONSTRAINT ck_correction_amounts CHECK (valueInMinor >= 0 AND valueOutMinor >= 0 AND debtReducedMinor >= 0 AND refundMinor >= 0
        AND keptAsCreditMinor >= 0 AND noRefundMinor >= 0 AND extraPaidMinor >= 0 AND extraCreditMinor >= 0),
      CONSTRAINT ck_correction_settled CHECK (debtReducedMinor + refundMinor + keptAsCreditMinor + noRefundMinor = GREATEST(valueInMinor - valueOutMinor, 0)),
      CONSTRAINT ck_correction_extra CHECK (extraPaidMinor + extraCreditMinor = GREATEST(valueOutMinor - valueInMinor, 0)),
      CONSTRAINT ck_correction_refund_method CHECK ((refundMinor > 0) = (refundMethod IS NOT NULL)),
      CONSTRAINT ck_correction_extra_method CHECK ((extraPaidMinor > 0) = (extraPaidMethod IS NOT NULL)),
      CONSTRAINT ck_correction_credit_customer CHECK (customerId IS NOT NULL OR (debtReducedMinor = 0 AND keptAsCreditMinor = 0 AND extraCreditMinor = 0)),
      CONSTRAINT ck_correction_return_only_in CHECK (type = 'exchange' OR valueOutMinor = 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);
  await run(`
    CREATE TABLE CorrectionItem (
      id CHAR(36) NOT NULL,
      businessId CHAR(36) NOT NULL,
      correctionId CHAR(36) NOT NULL,
      direction ENUM('in', 'out') NOT NULL,
      originalSaleItemId CHAR(36) NULL,
      productId CHAR(36) NOT NULL,
      sizeId CHAR(36) NULL,
      productName VARCHAR(80) NOT NULL,
      sizeLabel VARCHAR(20) NULL,
      unit VARCHAR(10) NOT NULL,
      unitLabel VARCHAR(20) NULL,
      unitScale TINYINT UNSIGNED NOT NULL,
      quantityUnits INT NOT NULL,
      priceMinor BIGINT NOT NULL,
      lineValueMinor BIGINT NOT NULL,
      priceNote VARCHAR(200) NULL,
      \`condition\` ENUM('restock', 'damaged') NULL,
      productVersion INT UNSIGNED NULL,
      sizeVersion INT UNSIGNED NULL,
      setPriceMinor BIGINT NULL,
      unitCostMinor BIGINT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_correction_item_business_id (businessId, id),
      KEY ix_correction_item_correction (businessId, correctionId),
      KEY ix_correction_item_sale_line (businessId, originalSaleItemId),
      CONSTRAINT fk_correction_item_correction FOREIGN KEY (businessId, correctionId) REFERENCES Correction (businessId, id),
      CONSTRAINT fk_correction_item_sale_line FOREIGN KEY (businessId, originalSaleItemId) REFERENCES SaleItem (businessId, id),
      CONSTRAINT fk_correction_item_product FOREIGN KEY (businessId, productId) REFERENCES Product (businessId, id),
      CONSTRAINT fk_correction_item_size FOREIGN KEY (businessId, productId, sizeId) REFERENCES ProductSize (businessId, productId, id),
      CONSTRAINT ck_correction_item_amounts CHECK (quantityUnits > 0 AND priceMinor >= 0 AND lineValueMinor >= 0),
      CONSTRAINT ck_correction_item_in CHECK ((direction = 'in') = (originalSaleItemId IS NOT NULL) AND (direction = 'in') = (\`condition\` IS NOT NULL))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);
  await run(`ALTER TABLE StockMovement
    ADD KEY ix_movement_correction (businessId, correctionId),
    ADD CONSTRAINT fk_movement_correction FOREIGN KEY (businessId, correctionId) REFERENCES Correction (businessId, id),
    ADD CONSTRAINT ck_movement_correction_link CHECK (
      (type NOT IN ('return_in', 'exchange_in', 'exchange_out') OR correctionId IS NOT NULL)
      AND (correctionId IS NULL OR type IN ('return_in', 'exchange_in', 'exchange_out', 'removal')))`);
}

// Removes them again (development only; production goes forward).
async function down(queryInterface) {
  const run = (sql) => queryInterface.sequelize.query(sql);
  await run(`ALTER TABLE StockMovement DROP CHECK ck_movement_correction_link, DROP FOREIGN KEY fk_movement_correction,
    DROP KEY ix_movement_correction`);
  await run('DROP TABLE CorrectionItem');
  await run('DROP TABLE Correction');
}

module.exports = { up, down };
