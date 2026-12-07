// reminder.record (BE13, Epic 5): the owner or a manager TAPPED SEND on a
// reminder for a customer ("Remind today"). It means exactly that: the app
// opened WhatsApp or SMS with the message and the person tapped Send; the
// app can't know whether the message was delivered. The reminder rule
// (src/services/reminderRule.js) then leaves the customer off the list for 7
// days. An associate's "Send balance" is not a reminder and is never sent
// here (associates are refused: FORBIDDEN).
//
// A CustomerReminder row is insert only (never changed or deleted outside
// deleteBusinessData), and it isn't money: it never touches the customer's
// balance or debt lots. It is accepted whatever the customer owes now (the
// person really tapped Send), so a reminder recorded offline is never lost.

const { z } = require('zod');
const { insertNew, clockSkew, lockCustomer } = require('./common');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const id = () => z.string().trim().toLowerCase().regex(UUID, 'Must be an ID made with crypto.randomUUID().');

const reminderSchema = z.object({
  reminderId: id(),
  customerId: id(),
  channel: z.enum(['whatsapp', 'sms'], { error: 'Choose whatsapp or sms.' }),
  recordedAt: z.iso.datetime({ error: 'Give the time Send was tapped (UTC ISO 8601).' }),
}).strict();

// Records one tapped Send. The customer is locked first (the global lock
// order), which also checks that it belongs to this business.
async function reminderHandler(ctx, p) {
  await lockCustomer(ctx, p.customerId);
  const recordedAt = new Date(p.recordedAt);
  const flags = { clockSkew: clockSkew(ctx, recordedAt) };
  await insertNew(ctx, 'CustomerReminder', {
    id: p.reminderId, customerId: p.customerId, deviceId: ctx.device.id, channel: p.channel, flags,
    recordedBy: ctx.user.id, recordedAt, receivedAt: ctx.now,
  });
  ctx.stamp('CustomerReminder', { id: p.reminderId });
  return { reminderId: p.reminderId, customerId: p.customerId, flags };
}

module.exports = {
  reminderRecord: { roles: ['owner', 'manager'], schema: reminderSchema, handler: reminderHandler },
};
