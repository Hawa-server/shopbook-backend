// The practice shop (BE16, Epic 0 AC40, Decision F-24): a second, separate
// business where the same team can practise. Because it IS a separate
// business, isolation, roles and sync work unchanged and practice records can
// never reach the real ones.
//
// - openPractice: makes it the first time anyone opens it (once per business).
// - resetPractice (owner): deletes its records through deleteBusinessData and
//   loads the samples again. practiceNumber goes up by 1, so a phone that
//   still holds the old records is told to clear them (409 PRACTICE_RESET).
//
// The samples go through the SAME operation handlers as real records, so
// prices, stock and debts are exactly what the app would have made. Sample
// customers have NO phone number: practice can't message a real person.

const { randomUUID, generateKeyPairSync } = require('node:crypto');
const locale = require('../locale');
const { AppError } = require('../lib/errors');
const { dateIn } = require('../lib/time');
const { SIZE_RANGES } = require('../catalog/sizeRanges');
const { operations } = require('../sync/operations');
const { applyInside, stampSequence, startSequence } = require('../sync/runOperation');
const { recordChange } = require('./changeLog');
const { deleteBusinessData } = require('./deleteBusinessData');
const { pickDeviceCode } = require('./devices');
const { takeTurn } = require('./practiceTeam');

const DEBT_DAYS_AGO = 10; // old enough to practise "Remind today" (7 days)
const DAY_MS = 24 * 60 * 60 * 1000;
const SAMPLE_DEVICE = 'Sample data';

// The sample products. Prices are in the currency's MAIN unit (cedis, not
// pesewas) and stock in the product's unit; sizes come from SIZE_RANGES.
const PRODUCTS = [
  { name: 'Black sandal', type: 'shoes', unit: 'pair', retail: 120, wholesale: 100, cost: 80, range: 'shoes_eu', sizes: ['40', '41', '42'], stock: 5 },
  { name: 'White sneaker', type: 'shoes', unit: 'pair', retail: 200, wholesale: 170, cost: 140, range: 'shoes_eu', sizes: ['41', '42', '43'], stock: 4 },
  { name: 'Plain T-shirt', type: 'clothing', unit: 'piece', retail: 50, wholesale: 40, cost: 30, range: 'clothing_letters', sizes: ['S', 'M', 'L', 'XL'], stock: 10 },
  { name: 'Gold kente', type: 'fabric', unit: 'yard', retail: 60, wholesale: 50, cost: 35, sizes: [], stock: 20 },
];
const CUSTOMERS = ['Practice customer Ama', 'Practice customer Kofi', 'Practice customer Esi'];
const DEBT = 150; // owed by the first customer

// The samples' "phone": a debt must say which device recorded it. It's a
// revoked device whose private key is thrown away, so nothing can sign as it.
async function sampleDevice(models, transaction, { businessId, userId, now }) {
  const existing = await models.Device.findOne({ where: { businessId, name: SAMPLE_DEVICE, isActive: false }, transaction });
  if (existing) return { device: existing, stamps: [] };
  const { x, y } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' });
  const device = await models.Device.create({
    id: randomUUID(), businessId, userId, deviceCode: await pickDeviceCode(models, transaction, businessId), name: SAMPLE_DEVICE,
    publicKey: { kty: 'EC', crv: 'P-256', x, y }, isActive: false, revokedAt: now, revokedBy: userId,
  }, { transaction });
  return { device, stamps: [{ model: 'Device', where: { id: device.id } }] };
}

// Loads the samples into a practice shop, recorded by its owner. Returns the
// rows that need sequence numbers (the caller gives them, last).
async function loadSamples(models, transaction, { practice, now }) {
  const businessId = practice.id;
  const membership = await models.Membership.findOne({ where: { businessId, role: 'owner', isActive: true }, transaction });
  const user = await models.User.findByPk(membership.userId, { transaction });
  const location = await models.Location.findOne({ where: { businessId }, transaction });
  const { device, stamps } = await sampleDevice(models, transaction, { businessId, userId: user.id, now });
  const context = { business: practice, user, membership, device, now };
  const apply = async (type, payload) => {
    const definition = operations[type];
    stamps.push(...await applyInside(models, transaction, context, definition, definition.schema.parse(payload)));
  };
  const minor = (amount) => amount * 10 ** locale.currency(practice.currency).minorUnits;
  const recordedAt = now.toISOString();

  for (const p of PRODUCTS) {
    const productId = randomUUID();
    await apply('product.upsert', {
      productId, baseVersion: null,
      fields: { name: p.name, type: p.type, unit: p.unit, retailMinor: minor(p.retail), wholesaleMinor: minor(p.wholesale), costMinor: minor(p.cost) },
    });
    const range = SIZE_RANGES.find((r) => r.code === p.range);
    const sizeIds = [];
    for (const label of p.sizes) {
      const sizeId = randomUUID();
      sizeIds.push(sizeId);
      await apply('size.upsert', { sizeId, productId, baseVersion: null, fields: { label, sortOrder: range.sizes.indexOf(label) } });
    }
    const quantityUnits = p.stock * (p.unit === 'yard' ? 2 : 1); // yards are stored as half yards
    for (const sizeId of sizeIds.length ? sizeIds : [null]) {
      await apply('stock.create', { movementId: randomUUID(), type: 'opening', locationId: location.id, productId, sizeId, quantityUnits, recordedAt });
    }
  }
  const customerIds = CUSTOMERS.map(() => randomUUID());
  for (const [i, name] of CUSTOMERS.entries()) {
    await apply('customer.upsert', { customerId: customerIds[i], baseVersion: null, fields: { name } });
  }
  await apply('openingDebt.create', {
    openingDebtId: randomUUID(), customerId: customerIds[0], amountMinor: minor(DEBT),
    owedSince: dateIn(practice.timezone, now.getTime() - DEBT_DAYS_AGO * DAY_MS), note: 'Practice debt', recordedAt,
  });
  return stamps;
}

// Opens the practice shop of `businessId`, making it if there isn't one yet:
// the same country, currency, settings, team and roles, one shop, and the
// samples. Two people opening it at the same moment take turns, so only one
// is made. Returns { practice, created }.
async function openPractice(models, transaction, { businessId, now }) {
  await takeTurn(models, transaction, businessId);
  const real = await models.Business.findByPk(businessId, { include: [{ model: models.BusinessSettings, as: 'settings' }], transaction });
  if (real.status !== 'active') throw new AppError(403, 'BUSINESS_CLOSING', 'This business has been closed by its owner.');
  const existing = await models.Business.findOne({ where: { practiceForBusinessId: businessId }, transaction });
  if (existing) return { practice: existing, created: false };

  const practice = await models.Business.create({
    id: randomUUID(), country: real.country, currency: real.currency, timezone: real.timezone,
    isPractice: true, practiceForBusinessId: businessId, practiceNumber: 1,
  }, { transaction });
  await startSequence(models, transaction, practice.id);
  // The memberships first: the settings and records point at them.
  const team = await models.Membership.findAll({ where: { businessId, isActive: true }, transaction });
  const owner = team.find((m) => m.role === 'owner');
  for (const m of team) {
    await models.Membership.create({ id: randomUUID(), businessId: practice.id, userId: m.userId, role: m.role, createdBy: owner.userId }, { transaction });
  }
  await models.BusinessSettings.create({
    businessId: practice.id, businessName: real.settings.businessName, defaultLanguage: real.settings.defaultLanguage,
    paymentMethods: real.settings.paymentMethods, updatedBy: owner.userId,
  }, { transaction });
  await models.Location.create({ id: randomUUID(), businessId: practice.id, name: real.settings.businessName, type: 'shop' }, { transaction });
  const samples = await loadSamples(models, transaction, { practice, now });
  const members = await models.Membership.findAll({ where: { businessId: practice.id }, attributes: ['id'], transaction });
  await stampSequence(models, transaction, practice.id, [
    { model: 'BusinessSettings', where: {} }, { model: 'Location', where: {} },
    ...members.map((m) => ({ model: 'Membership', where: { id: m.id } })), ...samples,
  ]);
  return { practice, created: true };
}

// Resets the practice shop of `businessId`: its records and photos go, its
// team, phones, shop and settings stay, and the samples come back, all in one
// transaction. Recorded in the REAL business's ChangeLog. Returns the practice
// shop with its new practiceNumber.
async function resetPractice(deps, { businessId, userId, now }) {
  const models = deps.getModels();
  const found = await models.Business.findOne({ where: { practiceForBusinessId: businessId } });
  if (!found) throw new AppError(404, 'NOT_FOUND', 'Not found');
  let practice;
  await deleteBusinessData(
    { models, sequelize: models.Business.sequelize, runTransaction: deps.runTransaction, storage: deps.photoStorage },
    {
      businessId: found.id, reason: 'practice_reset', now,
      // Runs in the same transaction, once the old records are gone.
      afterDelete: async (transaction) => {
        practice = await models.Business.findByPk(found.id, { transaction });
        const samples = await loadSamples(models, transaction, { practice, now });
        await recordChange(models, transaction, {
          businessId, entity: 'practice', entityId: practice.id, changedBy: userId, changedAt: now,
          after: { event: 'reset', practiceNumber: practice.practiceNumber },
        });
        await stampSequence(models, transaction, practice.id, samples);
      },
    },
  );
  return practice;
}

module.exports = { openPractice, resetPractice };
