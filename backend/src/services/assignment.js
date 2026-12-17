import { withTransaction } from '../config/database.js';
import { createEvent } from '../kafka/events.js';
import OutboxEvent from '../models/OutboxEvent.js';
import Repair, { activeStatuses, dispatchable, dispatchStatus } from '../models/Repair.js';
import RequestOffer from '../models/RequestOffer.js';
import User from '../models/User.js';
import { eligibleMechanic } from '../models/mechanicProfileSchema.js';
import { AuthError } from './authService.js';

const unavailable = 'This repair is no longer available.';
const busy = 'You already have an active repair.';
const resultFields = 'status assignedAt assignedMechanicId mechanic version';

function check(condition, message = unavailable, status = 409) {
  if (!condition) throw new AuthError(message, status);
}

export function parseAcceptance(requestId, body = {}) {
  const objectId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
  check(objectId(requestId), 'Invalid request ID.', 400);
  check(body && typeof body === 'object' && !Array.isArray(body)
    && Object.keys(body).every((key) => key === 'offerId' && objectId(body[key])),
  'Only a valid offerId may be supplied.', 400);
  return { requestId: requestId.toLowerCase(), offerId: body.offerId };
}

function response(job, replayed) {
  return {
    requestId: String(job._id), assignedMechanicId: String(job.assignedMechanicId),
    assignedAt: job.assignedAt, status: dispatchStatus(job), version: job.version, replayed,
  };
}

async function assign(session, mechanicId, { requestId, offerId }) {
  const job = await Repair.findById(requestId)
    .select(resultFields + ' customer vehicleType serviceType matchedAt').session(session).lean();
  check(job, 'Repair not found.', 404);
  const offer = await RequestOffer.findOne({
    requestId, mechanicId, ...(offerId && { _id: offerId }),
  }).session(session).lean();
  check(offer && !job.customer.equals(mechanicId), 'A personal offer is required.', 403);

  // A retry after commit needs no new reservation, heartbeat or unexpired offer.
  if (job.assignedMechanicId?.equals(mechanicId) && job.mechanic?.equals(mechanicId)
    && offer.status === 'accepted') return response(job, true);

  check(job.status === 'requested' && !job.mechanic && !job.assignedMechanicId && !job.assignedAt
    && job.matchedAt && offer.status === 'pending' && job.version === offer.requestVersion);
  // Legacy jobs can predate the account reservation. The unique active-repair
  // index remains the final backstop for writers using the older API.
  check(!await Repair.exists({ mechanic: mechanicId, status: { $in: activeStatuses } }).session(session), busy);

  const eligible = { _id: mechanicId, ...eligibleMechanic(job) };
  const reservation = await User.findOneAndUpdate({
    ...eligible, activeRequestId: null, presenceOwner: { $type: 'string', $ne: '' },
    $expr: { $gt: ['$onlineUntil', '$$NOW'] },
  }, { $set: { activeRequestId: job._id } }, { session, returnDocument: 'after', timestamps: false })
    .select('onlineUntil').lean();
  if (!reservation) {
    const account = await User.findOne(eligible).select('activeRequestId').session(session).lean();
    check(account, 'You are not eligible for this repair.', 403);
    throw new AuthError(account.activeRequestId ? busy : 'Go online to accept this repair.', 409);
  }

  // The request and reservation are independent contention points. MongoDB
  // retries a write conflict with a new snapshot of both documents.
  const assigned = await Repair.findOneAndUpdate({
    ...dispatchable({ aggregateId: requestId, aggregateVersion: offer.requestVersion }),
    matchedAt: { $ne: null }, declinedBy: { $ne: mechanicId }, customer: { $ne: mechanicId },
    $and: [
      { $expr: { $gt: [offer.expiresAt, '$$NOW'] } },
      { $expr: { $gt: [reservation.onlineUntil, '$$NOW'] } },
    ],
  }, {
    $set: { status: 'accepted', mechanic: mechanicId, assignedMechanicId: mechanicId },
    $currentDate: { assignedAt: true }, $inc: { version: 1 },
  }, { session, returnDocument: 'after' }).select(resultFields).lean();
  check(assigned);

  const accepted = await RequestOffer.updateOne({
    _id: offer._id, mechanicId, requestId, status: 'pending', requestVersion: offer.requestVersion,
    $expr: { $gt: ['$expiresAt', '$$NOW'] },
  }, { $set: { status: 'accepted' } }, { session });
  check(accepted.modifiedCount === 1);

  const created = await OutboxEvent.findOne({ 'event.eventId': 'request-created:' + requestId })
    .select('event.correlationId').session(session).lean();
  const event = createEvent({
    eventId: 'request-assigned:' + requestId, eventType: 'REQUEST_ASSIGNED',
    aggregateId: requestId, aggregateVersion: assigned.version, timestamp: assigned.assignedAt.toISOString(),
    correlationId: created?.event.correlationId ?? requestId,
    payload: { requestId, mechanicId: String(mechanicId) },
  });
  await OutboxEvent.create([{ event }], { session });
  return response(assigned, false);
}

export async function acceptRequest(mechanicId, input) {
  try {
    // Keep driver error labels intact until withTransaction has finished its
    // transient transaction retries and any uncertain commit retries.
    return await withTransaction((session) => assign(session, mechanicId, input));
  } catch (error) {
    if (error instanceof AuthError) throw error;
    if (error.code === 11000 && error.keyPattern?.mechanic) throw new AuthError(busy, 409);
    console.error('Assignment transaction could not be confirmed.', error.code ?? error.name);
    throw new AuthError('Could not confirm assignment. Retry this same request.', 503);
  }
}

// Cancellation still only permits a searching request. It competes with
// acceptance on that document and cannot free an unrelated reservation.
export async function finishRepair(filter, update, standalone) {
  if (standalone) return Repair.findOneAndUpdate({ ...filter, assignedMechanicId: null }, update);
  return withTransaction(async (session) => {
    const job = await Repair.findOneAndUpdate(filter, update, { session }).select('customer mechanic assignedMechanicId');
    if (!job) return null;
    if (job.assignedMechanicId) {
      check(job.assignedMechanicId.equals(job.mechanic), 'The assigned mechanic has changed.');
      const released = await User.updateOne({ _id: job.assignedMechanicId, activeRequestId: job._id },
        { $unset: { activeRequestId: 1 } }, { session, timestamps: false });
      check(released.modifiedCount === 1, 'Could not release this repair reservation.');
    } else {
      // Legacy jobs and cancelled searches normally have no reservation.
      await User.updateOne({ activeRequestId: job._id }, { $unset: { activeRequestId: 1 } },
        { session, timestamps: false });
    }
    return job;
  });
}
