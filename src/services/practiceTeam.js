// The practice shop's team (BE16): always a COPY of the real shop's. Every
// team change in the real business (someone added, accepting an invitation,
// a new role, removed) is copied in the SAME transaction, so the two can
// never drift apart. Invitations not accepted yet aren't copied: the person
// isn't in the team until they accept.

const { randomUUID } = require('node:crypto');
const devices = require('./devices');
const { stampSequence } = require('../sync/runOperation');

// Makes team changes, opening and resetting the practice shop take turns for
// one real business. It must be the transaction's FIRST statement: an UPDATE
// holds the business's row until the commit (no explicit lock: only
// runOperation locks rows), and every read after it sees what the previous
// one committed. Without it, someone added while the practice shop is being
// created could be missing from it for good.
async function takeTurn(models, transaction, businessId) {
  await models.Business.sequelize.query('UPDATE Business SET updatedAt = NOW(3) WHERE id = :businessId', { replacements: { businessId }, transaction });
}

// The same, for someone answering an invitation (they know only its ID).
async function takeTurnForInvitation(models, transaction, { membershipId, userId }) {
  await models.Business.sequelize.query(
    'UPDATE Business b JOIN Membership m ON m.businessId = b.id SET b.updatedAt = NOW(3) WHERE m.id = :membershipId AND m.userId = :userId',
    { replacements: { membershipId, userId }, transaction },
  );
}

// Copies one person's place in the real team to its practice shop, if it has
// one. Removing them also revokes their phones there. Call it LAST in the
// transaction: it takes the practice shop's own sequence numbers.
async function copyMember(models, transaction, { businessId, userId, changedBy, now }) {
  const practice = await models.Business.findOne({ where: { practiceForBusinessId: businessId }, transaction });
  if (!practice) return;
  const find = (id) => models.Membership.findOne({ where: { businessId: id, userId }, transaction });
  const real = await find(businessId);
  const copy = await find(practice.id);
  const active = Boolean(real?.isActive);
  const stamps = [];
  if (active && !copy) {
    const id = randomUUID();
    await models.Membership.create({ id, businessId: practice.id, userId, role: real.role, createdBy: changedBy }, { transaction });
    stamps.push({ model: 'Membership', where: { id } });
  } else if (copy && (copy.isActive !== active || (active && copy.role !== real.role))) {
    await copy.update(active ? { isActive: true, role: real.role, removedAt: null } : { isActive: false, removedAt: now }, { transaction });
    stamps.push({ model: 'Membership', where: { id: copy.id } });
    if (!active) {
      const revoked = await devices.revokeDevices(models, transaction, { businessId: practice.id, where: { userId }, revokedBy: changedBy, now });
      stamps.push(...revoked.map((id) => ({ model: 'Device', where: { id } })));
    }
  }
  await stampSequence(models, transaction, practice.id, stamps);
}

module.exports = { takeTurn, takeTurnForInvitation, copyMember };
