// What each role may see of a sale (BE8) and of a repayment's flags (BE9),
// used by the pull and by the operations' own results, so the rules live in ONE place:
// - `unitCostMinor` and the `belowCost` flag: owner only (cost is the
//   owner's; "Sold below cost" would reveal it).
// - `olderPrice`, `overCreditLimit`, `afterDayClose`, `roundedLine`,
//   `methodDisabled`: owner and manager.
// - `belowZeroOnArrival`, `clockSkew`: everyone who can see the sale.
// Associates only ever receive their OWN sales (the pull filters them).

const FLAG_ROLES = {
  belowCost: ['owner'],
  olderPrice: ['owner', 'manager'],
  overCreditLimit: ['owner', 'manager'],
  afterDayClose: ['owner', 'manager'],
  roundedLine: ['owner', 'manager'],
  methodDisabled: ['owner', 'manager'],
  overpaid: ['owner', 'manager'], // repayments (BE9)
  overReturn: ['owner', 'manager'], // corrections (BE10): more came back than was sold (two phones offline)
  refundCheck: ['owner', 'manager'], // corrections (BE10): more money back than the rules allow
  afterReturnPeriod: ['owner', 'manager'], // corrections (BE10): after the business's return period
  closedTwice: ['owner', 'manager'], // day closes (BE12): two phones closed the same day offline
  belowZeroOnArrival: ['owner', 'manager', 'associate'],
  clockSkew: ['owner', 'manager', 'associate'],
};

// BIGINT money columns can come back as strings: always hand out numbers.
const num = (v) => (v === null || v === undefined ? null : Number(v));

// The flags `role` may see (a flag not listed above is never sent).
function flagsFor(role, flags) {
  return Object.fromEntries(Object.entries(flags ?? {}).filter(([name]) => FLAG_ROLES[name]?.includes(role)));
}

// A correction (BE10) as sent to `role`, with its items inside it; cost
// (items going out, Part B) only for the owner.
function correctionView(c, role) {
  return {
    id: c.id, receiptNumber: c.receiptNumber, type: c.type, locationId: c.locationId, deviceId: c.deviceId,
    originalSaleId: c.originalSaleId, customerId: c.customerId ?? null, reason: c.reason, note: c.note ?? null,
    valueInMinor: num(c.valueInMinor), valueOutMinor: num(c.valueOutMinor), debtReducedMinor: num(c.debtReducedMinor),
    refundMinor: num(c.refundMinor), refundMethod: c.refundMethod ?? null,
    ...(role === 'associate' ? {} : { refundExcessMinor: num(c.refundExcessMinor) }), // owner and manager only
    keptAsCreditMinor: num(c.keptAsCreditMinor),
    noRefundMinor: num(c.noRefundMinor), extraPaidMinor: num(c.extraPaidMinor), extraPaidMethod: c.extraPaidMethod ?? null,
    extraCreditMinor: num(c.extraCreditMinor),
    flags: flagsFor(role, c.flags), recordedBy: c.recordedBy, recordedAt: c.recordedAt, receivedAt: c.receivedAt,
    items: (c.items ?? []).map((i) => ({
      id: i.id, direction: i.direction, originalSaleItemId: i.originalSaleItemId ?? null, originalCorrectionItemId: i.originalCorrectionItemId ?? null, productId: i.productId, sizeId: i.sizeId ?? null,
      productName: i.productName, sizeLabel: i.sizeLabel ?? null, unit: i.unit, unitLabel: i.unitLabel ?? null, unitScale: i.unitScale,
      quantityUnits: i.quantityUnits, priceMinor: num(i.priceMinor), lineValueMinor: num(i.lineValueMinor), priceNote: i.priceNote ?? null,
      condition: i.condition ?? null, productVersion: i.productVersion ?? null, sizeVersion: i.sizeVersion ?? null, setPriceMinor: num(i.setPriceMinor),
      ...(role === 'owner' ? { unitCostMinor: num(i.unitCostMinor) } : {}),
    })),
  };
}

// A sale as sent to `role`, with its lines and payments inside it.
function saleView(sale, role) {
  return {
    id: sale.id, receiptNumber: sale.receiptNumber, locationId: sale.locationId, deviceId: sale.deviceId,
    customerId: sale.customerId ?? null, priceType: sale.priceType,
    subtotalMinor: num(sale.subtotalMinor), paidMinor: num(sale.paidMinor), creditMinor: num(sale.creditMinor),
    flags: flagsFor(role, sale.flags), recordedBy: sale.recordedBy, recordedAt: sale.recordedAt, receivedAt: sale.receivedAt,
    items: (sale.items ?? []).map((i) => ({
      id: i.id, productId: i.productId, sizeId: i.sizeId ?? null, productName: i.productName, sizeLabel: i.sizeLabel ?? null,
      unit: i.unit, unitLabel: i.unitLabel ?? null, unitScale: i.unitScale, quantityUnits: i.quantityUnits,
      productVersion: i.productVersion, sizeVersion: i.sizeVersion ?? null,
      setPriceMinor: num(i.setPriceMinor), agreedPriceMinor: num(i.agreedPriceMinor), lineTotalMinor: num(i.lineTotalMinor),
      priceNote: i.priceNote ?? null,
      ...(role === 'owner' ? { unitCostMinor: num(i.unitCostMinor) } : {}),
    })),
    payments: (sale.payments ?? []).map((p) => ({ id: p.id, method: p.method, amountMinor: num(p.amountMinor) })),
  };
}

module.exports = { FLAG_ROLES, flagsFor, saleView, correctionView };
