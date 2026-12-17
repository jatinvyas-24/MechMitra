import { withTransaction } from '../config/database.js';
import Notification from '../models/Notification.js';
import OutboxEvent from '../models/OutboxEvent.js';
import Repair, { activeStatuses } from '../models/Repair.js';
import RequestOffer from '../models/RequestOffer.js';
import User from '../models/User.js';
import { emitRepairState } from '../sockets/offerEvents.js';
import { projectAssignment } from './mechanicPresence.js';

// A crash between publishing the socket packets and this commit may replay
// hints. Never create a second inbox entry or reset a read notification.
async function recordDelivery(rowId, customer, winner) {
  await withTransaction(async (session) => {
    const marked = await OutboxEvent.updateOne({ _id: rowId, synchronizedAt: null },
      { $currentDate: { synchronizedAt: true } }, { session });
    if (!marked.modifiedCount) return;
    const notices = winner ? [
      { userId: customer, title: 'Mechanic assigned', message: 'A mechanic accepted your repair request.' },
      { userId: winner, title: 'Assignment confirmed', message: 'Your repair is ready in Active repair.' },
    ] : [
      { userId: customer, title: 'Request expired', message: 'No mechanic accepted in time. You can request help again.' },
    ];
    await Notification.insertMany(notices, { session });
  });
}

export async function synchronizeRepair(event, redis, config, heartbeat) {
  const { aggregateId: requestId, aggregateVersion: requestVersion, eventId, eventType } = event;
  const assigned = eventType === 'REQUEST_ASSIGNED';
  const winner = assigned ? event.payload.mechanicId : null;
  if ((!assigned && eventType !== 'REQUEST_EXPIRED') || requestVersion < 2
    || eventId !== (assigned ? 'request-assigned:' : 'request-expired:') + requestId
    || !/^[a-f0-9]{24}$/.test(requestId) || (assigned && !/^[a-f0-9]{24}$/.test(winner))) return;

  // The outbox can still be awaiting settlement when the broker delivers.
  // Verify the original event and the current owner before addressing any room.
  const row = await OutboxEvent.findOne({
    'event.eventId': eventId, 'event.eventType': eventType, 'event.aggregateId': requestId,
    'event.aggregateVersion': requestVersion, synchronizedAt: null,
    ...(assigned && { 'event.payload.mechanicId': winner }),
  }).select('_id').readConcern('majority').lean();
  if (!row) return;
  const job = await Repair.findOne({
    _id: requestId,
    ...(assigned ? {
      status: { $in: activeStatuses }, version: { $gte: requestVersion },
      assignedMechanicId: winner, mechanic: winner,
    } : { status: 'expired', version: requestVersion, assignedMechanicId: null, mechanic: null }),
  }).select('customer').readConcern('majority').lean();
  if (!job) return;

  if (!redis.isOpen) await redis.connect();
  if (assigned) await projectAssignment(event, redis, config);
  const mechanic = assigned ? await User.findById(winner).select('name mobileNumber').lean() : null;
  const hint = { eventId, requestId, requestVersion };
  let after;
  // The unique (requestId, mechanicId) index supports bounded keyset pages.
  // Send the owner and winner with the first page, even for an empty search.
  for (;;) {
    await heartbeat();
    const offers = await RequestOffer.find({
      requestId, requestVersion: requestVersion - 1, ...(after && { mechanicId: { $gt: after } }),
    }).select('mechanicId').sort({ mechanicId: 1 }).limit(config.batchSize).readConcern('majority').lean();
    if (after && !offers.length) break;
    const others = offers.map((offer) => String(offer.mechanicId)).filter((id) => id !== winner);
    if (!after || others.length) {
      await emitRepairState(redis, config.socketKey, hint, {
        customer: after ? null : job.customer, winner, mechanic, others,
      });
    }
    if (offers.length < config.batchSize) break;
    after = offers.at(-1).mechanicId;
  }
  await recordDelivery(row._id, job.customer, winner);
}
