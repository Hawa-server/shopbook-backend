// deleteBusinessData (BE15): the ONE place in the code that deletes a
// business's records. Permanent records (sales, repayments, stock…) are never
// deleted anywhere else (a code-rule test checks it). Allowed only for:
// - 'purge_closed': a business whose owner asked to close it at least 30 days
//   ago and didn't cancel (Decision F-23), run by the purge support script;
// - 'practice_reset': the owner resetting the practice shop (BE16): at once,
//   and only its records; its team, phones and settings stay.
//
// Order: the photo FILES first (everything under <businessId>/ in photo
// storage), then every row of the business in ONE transaction, then the
// Business row itself, with a SupportAction written in the same transaction
// (the log outlives the business). If the transaction fails, nothing of the
// rows is deleted and the script can simply be run again.
//
// Which tables: every table with a businessId column, found in the database
// itself (information_schema), so a table added by a later task can't be
// forgotten. They're deleted children first, using the database's own foreign
// keys to decide the order; a table that points at itself (a reversal and its
// original, a day close and the close it replaced) is emptied in rounds, each
// round deleting the rows nothing still points at.

const { randomUUID } = require('node:crypto');
const { SEQUENCE_TABLE } = require('../sync/runOperation');

const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_DAYS = 30;
// Never deleted with a business: the log of what support scripts did.
const KEEP = new Set(['SupportAction']);
// Kept when a practice shop is RESET: the team, their phones (with the
// one-time numbers that stop replays), the shop, its settings and its counter
// (sequence numbers only ever go up).
const KEEP_ON_RESET = new Set(['Membership', 'Device', 'DeviceRequestNonce', 'DeviceChallenge', 'Location', 'BusinessSettings', SEQUENCE_TABLE]);

// Thrown when the business may not be deleted; the message says why.
class DeleteRefused extends Error {}

// The tables holding one business's rows, children before parents, each with
// the columns by which it points at itself. Read from information_schema.
async function businessTables(sequelize, transaction) {
  const [columns] = await sequelize.query(
    "SELECT TABLE_NAME AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'businessId'",
    { transaction },
  );
  const tables = new Set(columns.map((c) => c.t).filter((t) => !KEEP.has(t)));
  const [keys] = await sequelize.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, REFERENCED_TABLE_NAME AS ref FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL`,
    { transaction },
  );
  const parents = new Map([...tables].map((t) => [t, new Set()]));
  const selfColumns = new Map([...tables].map((t) => [t, new Set()]));
  for (const k of keys) {
    if (!tables.has(k.t)) continue;
    if (k.ref === k.t) { if (k.c !== 'businessId') selfColumns.get(k.t).add(k.c); continue; }
    if (tables.has(k.ref)) parents.get(k.t).add(k.ref);
  }
  // Children first: a table is deleted once no remaining table points at it.
  const order = [];
  const left = new Set(tables);
  while (left.size > 0) {
    const ready = [...left].filter((t) => ![...left].some((other) => other !== t && parents.get(other).has(t))).sort();
    if (ready.length === 0) throw new Error(`deleteBusinessData: the tables ${[...left].join(', ')} point at each other`);
    for (const t of ready) { order.push({ table: t, selfColumns: [...selfColumns.get(t)] }); left.delete(t); }
  }
  return order;
}

// Deletes one table's rows of the business; for a table that points at
// itself, in rounds (rows nothing else still points at first). Returns the count.
async function deleteRows(sequelize, transaction, { table, selfColumns }, businessId) {
  const q = (sql) => sequelize.query(sql, { replacements: { businessId }, transaction });
  if (selfColumns.length === 0) {
    const [result] = await q(`DELETE FROM \`${table}\` WHERE businessId = :businessId`);
    return result.affectedRows;
  }
  const stillPointedAt = selfColumns
    .map((c) => `id IN (SELECT ${c} FROM (SELECT \`${c}\` FROM \`${table}\` WHERE businessId = :businessId AND \`${c}\` IS NOT NULL) AS p_${c})`)
    .join(' OR ');
  let total = 0;
  for (;;) {
    const [result] = await q(`DELETE FROM \`${table}\` WHERE businessId = :businessId AND NOT (${stillPointedAt})`);
    total += result.affectedRows;
    if (result.affectedRows === 0) break;
  }
  const [[left]] = await q(`SELECT COUNT(*) AS n FROM \`${table}\` WHERE businessId = :businessId`);
  if (Number(left.n) > 0) throw new Error(`deleteBusinessData: ${table} rows point at each other in a loop`);
  return total;
}

// Checks the business may be deleted for `reason` right now (a plain read,
// for a clear message; the transaction checks again atomically).
async function checkAllowed(models, businessId, reason, now) {
  const business = await models.Business.findOne({ where: { id: businessId } });
  if (!business) throw new DeleteRefused('No such business.');
  if (reason === 'practice_reset') {
    if (!business.isPractice) throw new DeleteRefused('Only a practice shop can be reset.');
    return business;
  }
  if (reason !== 'purge_closed') throw new DeleteRefused(`Unknown reason "${reason}".`);
  if (business.isPractice) throw new DeleteRefused('A practice shop is reset, not purged.');
  if (business.status !== 'closing' || !business.closeRequestedAt) throw new DeleteRefused('This business is not closing: its owner never asked to close it, or cancelled.');
  const due = new Date(new Date(business.closeRequestedAt).getTime() + GRACE_DAYS * DAY_MS);
  if (now < due) throw new DeleteRefused(`This business can't be deleted before ${due.toISOString()} (30 days after its owner asked to close it).`);
  return business;
}

// Checks again inside the transaction, atomically and FIRST: the UPDATE holds
// the business's row until the commit (no explicit lock: only runOperation
// locks rows). A purge: an owner cancelling at the same moment either wins
// before it (nothing is deleted) or finds the business gone. A reset: waits
// for syncs of the practice shop in progress and gives it its new number, so
// later ones from before the reset are refused; the real business's row
// first, as team changes do, so the two take turns.
async function claim(sequelize, transaction, business, reason, now) {
  const run = async (sql, values) => (await sequelize.query(sql, { replacements: { id: business.id, now, ...values }, transaction }))[0].affectedRows;
  if (reason === 'practice_reset') {
    await run('UPDATE Business SET updatedAt = NOW(3) WHERE id = :realId', { realId: business.practiceForBusinessId });
    if (await run("UPDATE Business SET practiceNumber = practiceNumber + 1 WHERE id = :id AND isPractice = 1 AND status = 'active'") === 1) return;
  } else {
    const due = new Date(now.getTime() - GRACE_DAYS * DAY_MS);
    if (await run("UPDATE Business SET updatedAt = :now WHERE id = :id AND status = 'closing' AND isPractice = 0 AND closeRequestedAt <= :due", { due }) === 1) return;
  }
  throw new DeleteRefused('The business changed meanwhile (closing was requested or cancelled?).');
}

// Deletes everything of one business. `deps`: { models, sequelize,
// runTransaction, storage }; `request`: { businessId, reason, performedBy,
// note, now, afterDelete }. A purge also deletes the business's practice shop
// and both Business rows; a reset keeps the rows in KEEP_ON_RESET, then runs
// `afterDelete(transaction)` (the samples). Returns { photos, rows: { table: count } }.
async function deleteBusinessData(deps, { businessId, reason, performedBy, note, now, afterDelete }) {
  const { models, sequelize, runTransaction, storage } = deps;
  const purge = reason === 'purge_closed';
  // 1. Check first (a plain read), so a refused business loses no file.
  const business = await checkAllowed(models, businessId, reason, now);
  // A closing business can't open a practice shop, so this list can't grow.
  const practice = purge ? await models.Business.findOne({ where: { practiceForBusinessId: businessId }, attributes: ['id'] }) : null;
  const ids = [...(practice ? [practice.id] : []), businessId]; // the practice shop first: it points at its business
  // 2. The photo files, before the rows.
  let photos = 0;
  for (const id of ids) photos += await storage.removeBusiness(id);
  // 3. Every row, then the business, and the log entry, in one transaction.
  return runTransaction(async (transaction) => {
    await claim(sequelize, transaction, business, reason, now);
    const rows = {};
    const count = (table, n) => { rows[table] = (rows[table] ?? 0) + n; };
    const steps = (await businessTables(sequelize, transaction)).filter((step) => purge || !KEEP_ON_RESET.has(step.table));
    for (const id of ids) {
      for (const step of steps) count(step.table, await deleteRows(sequelize, transaction, step, id));
      if (!purge) continue;
      const [result] = await sequelize.query('DELETE FROM Business WHERE id = :id', { replacements: { id }, transaction });
      count('Business', result.affectedRows);
    }
    if (purge) {
      await models.SupportAction.create({
        id: randomUUID(), action: reason, businessId, performedBy, reason: note,
        details: { photos, rows }, createdAt: now,
      }, { transaction });
    }
    if (afterDelete) await afterDelete(transaction);
    return { photos, rows };
  });
}

module.exports = { deleteBusinessData, DeleteRefused, GRACE_DAYS };
