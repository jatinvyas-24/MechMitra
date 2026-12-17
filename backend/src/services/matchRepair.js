import { withTransaction } from '../config/database.js';
import { createEvent } from '../kafka/events.js';
import OutboxEvent from '../models/OutboxEvent.js';
import Repair, { activeStatuses, dispatchable, validPosition } from '../models/Repair.js';
import RequestOffer from '../models/RequestOffer.js';
import User from '../models/User.js';
import { eligibleMechanic, supportedServices, supportedVehicles } from '../models/mechanicProfileSchema.js';
import { nearbyMechanics } from './nearbyMechanics.js';

export class InvalidRequest extends Error {}
class SearchExpired extends Error {}

async function newRecipients(request, ids, session) {
  const excluded = new Set([String(request.customer), ...(request.declinedBy ?? []).map(String)]);
  const candidates = ids.filter((id) => !excluded.has(id));
  if (!candidates.length) return [];

  const users = await User.find({
    _id: { $in: candidates }, activeRequestId: null, ...eligibleMechanic(request),
  }).select('_id').session(session).lean();
  if (!users.length) return [];

  const mechanicIds = users.map((user) => user._id);
  const busy = await Repair.find({ mechanic: { $in: mechanicIds }, status: { $in: activeStatuses } })
    .select('mechanic').session(session).lean();
  const prior = await RequestOffer.find({ requestId: request._id, mechanicId: { $in: mechanicIds } })
    .select('mechanicId').session(session).lean();
  for (const row of busy) excluded.add(String(row.mechanic));
  for (const row of prior) excluded.add(String(row.mechanicId));
  return mechanicIds.filter((id) => !excluded.has(String(id)));
}

function notification(event, offer) {
  const requestId = event.aggregateId;
  const recipientId = String(offer.mechanicId);
  return {
    event: createEvent({
      eventType: 'REQUEST_OFFERED', eventId: 'request-offered:' + requestId + ':' + recipientId,
      aggregateId: requestId, aggregateVersion: event.aggregateVersion, correlationId: event.correlationId,
      payload: { requestId, recipientId, offerId: String(offer._id) },
    }),
  };
}

async function persistPage(event, { ids, last }, session) {
  const filter = { ...dispatchable(event), matchedAt: null };
  const request = await Repair.findOne(filter)
    .select('customer declinedBy expiresAt vehicleType serviceType').session(session).lean();
  if (!request) return false;

  const recipients = await newRecipients(request, ids, session);
  if (!last && !recipients.length) return true;

  // Writing the request forces a conflict with cancellation, assignment and
  // parallel deliveries. Keep the business version and updatedAt unchanged.
  const guard = await Repair.updateOne(filter, {
    $inc: { offerCount: recipients.length },
    ...(last && { $currentDate: { matchedAt: true } }),
  }, { session, timestamps: false });
  if (!guard.matchedCount) return false;

  if (recipients.length) {
    const offers = await RequestOffer.insertMany(recipients.map((mechanicId) => ({
      requestId: request._id, mechanicId, requestVersion: event.aggregateVersion, expiresAt: request.expiresAt,
    })), { session });
    await OutboxEvent.insertMany(offers.map((offer) => notification(event, offer)), { session });
  }
  // Abort the entire page if the deadline passed during the bulk insert.
  if (!await Repair.exists(dispatchable(event)).session(session)) throw new SearchExpired();
  return true;
}

export async function matchRepair(event, redis, settings, heartbeat) {
  if (!/^[a-f0-9]{24}$/.test(event.aggregateId) || event.aggregateVersion < 1) {
    throw new InvalidRequest('INVALID_REQUEST_ID_OR_VERSION');
  }
  const request = await Repair.findOne({ ...dispatchable(event), matchedAt: null })
    .select('location vehicleType serviceType').readConcern('majority').lean();
  if (!request) return; // Already processed, stale, closed, missing or expired.
  const coordinates = request.location?.coordinates;
  if (request.location?.type !== 'Point' || !validPosition(coordinates) || Math.abs(coordinates[1]) > 85.05112878) {
    throw new InvalidRequest('INVALID_SEARCH_LOCATION');
  }
  if (!supportedServices.includes(request.serviceType) || !supportedVehicles.includes(request.vehicleType)) {
    throw new InvalidRequest('INVALID_SEARCH_SERVICE_OR_VEHICLE');
  }
  if (!redis.isOpen) await redis.connect();
  for await (const page of nearbyMechanics(redis, coordinates, settings)) {
    await heartbeat();
    try {
      if (!await withTransaction((session) => persistPage(event, page, session))) return;
    } catch (error) {
      if (error instanceof SearchExpired) return;
      throw error;
    }
  }
}
