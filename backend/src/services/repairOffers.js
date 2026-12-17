import { withTransaction } from '../config/database.js';
import Repair, { activeStatuses, dispatchable } from '../models/Repair.js';
import RequestOffer from '../models/RequestOffer.js';
import User from '../models/User.js';
import { AuthError } from './authService.js';
import { availableMechanics } from './nearbyMechanics.js';
import { emitOffers } from '../sockets/offerEvents.js';

const pending = () => ({ status: 'pending', expiresAt: { $gt: new Date() } });

// Both recovery and live delivery require a complete, current search. Keep
// coordinates and free text out of the worker's projection entirely.
async function activeOffers(offers, profiles, cards = false) {
  if (!offers.length) return [];
  const requests = await Repair.find({
    ...dispatchable({
      aggregateId: { $in: offers.map((offer) => offer.requestId) },
      aggregateVersion: { $gte: 1 },
    }),
    matchedAt: { $ne: null },
  }).select('version expiresAt declinedBy vehicleType serviceType'
    + (cards ? ' position problem description preference createdAt' : '')).readConcern('majority').lean();
  const byId = new Map(requests.map((request) => [String(request._id), request]));
  const result = [];
  for (const offer of offers) {
    const request = byId.get(String(offer.requestId));
    const profile = profiles.get(String(offer.mechanicId));
    if (!request || request.version !== offer.requestVersion || offer.expiresAt <= new Date()
      || request.declinedBy?.some((id) => id.equals(offer.mechanicId))
      || !profile?.vehicleTypes?.includes(request.vehicleType)
      || (profile.serviceTypes !== undefined && !profile.serviceTypes?.includes(request.serviceType))) continue;
    const expiresAt = new Date(Math.min(offer.expiresAt, request.expiresAt));
    if (expiresAt > new Date()) result.push({ ...offer, expiresAt, request });
  }
  return result;
}

export async function deliverOffers(events, redis, config) {
  const offers = await RequestOffer.find({
    ...pending(), _id: { $in: events.map(({ payload }) => payload.offerId) },
  }).readConcern('majority').lean();
  const byId = new Map(offers.map((offer) => [String(offer._id), offer]));
  const verified = new Map();
  for (const { payload, aggregateVersion } of events) {
    const offer = byId.get(payload.offerId);
    if (offer && String(offer.requestId) === payload.requestId && String(offer.mechanicId) === payload.recipientId
      && offer.requestVersion === aggregateVersion) verified.set(payload.offerId, offer);
  }
  if (!verified.size) return;
  if (!redis.isOpen) await redis.connect();
  const recipients = [...new Set([...verified.values()].map((offer) => String(offer.mechanicId)))];
  const available = await availableMechanics(redis, recipients, config);
  if (!available.length) return;
  const [accounts, busy] = await Promise.all([
    User.find({ _id: { $in: available }, emailVerified: true, activeRequestId: null })
      .select('mechanicProfile.vehicleTypes mechanicProfile.serviceTypes').lean(),
    Repair.find({ mechanic: { $in: available }, status: { $in: activeStatuses } }).select('mechanic').lean(),
  ]);
  const profiles = new Map(accounts.map((user) => [String(user._id), user.mechanicProfile]));
  for (const job of busy) profiles.delete(String(job.mechanic));
  const ready = await activeOffers([...verified.values()], profiles);
  await emitOffers(redis, config.socketKey, ready);
}

export function distance([x, y], [lon, lat]) {
  const rad = Math.PI / 180;
  const h = Math.sin((lat - y) * rad / 2) ** 2
    + Math.cos(y * rad) * Math.cos(lat * rad) * Math.sin((lon - x) * rad / 2) ** 2;
  return Math.round(127420 * Math.asin(Math.sqrt(Math.min(1, h)))) / 10;
}

// Mask common contact details and coordinate pairs typed into free text.
export function preview(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+/gi, '[hidden]')
    .replace(/[-+]?\d{1,3}\.\d+[,\s]+[-+]?\d{1,3}\.\d+/g, '[hidden]')
    .replace(/(?:\+?\d[ ().-]*){7,}\d/g, '[hidden]').slice(0, 300);
}

export async function incomingOffers(account, position) {
  const offers = await RequestOffer.find({ mechanicId: account._id, ...pending() }).readConcern('majority').lean();
  const profiles = new Map([[String(account._id), account.mechanicProfile]]);
  const active = await activeOffers(offers, profiles, true);
  return active.map(({ _id, requestId, requestVersion, expiresAt, request }) => ({
    _id: requestId, offerId: _id, requestVersion, expiresAt, vehicleType: request.vehicleType,
    problem: preview(request.problem), description: preview(request.description), preference: request.preference,
    distanceKm: distance(request.position, position), createdAt: request.createdAt,
  })).sort((a, b) => b.preference.localeCompare(a.preference) || b.createdAt - a.createdAt);
}

export async function declineOffer(mechanicId, requestId, offerId) {
  if (![requestId, offerId].every((id) => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id))) {
    throw new AuthError('A valid offer and request are required.', 400);
  }
  await withTransaction(async (session) => {
    const offer = await RequestOffer.findOne({ _id: offerId, mechanicId, requestId }).session(session);
    if (offer?.status === 'declined') return;
    if (!offer || offer.status !== 'pending' || offer.expiresAt <= new Date()) {
      throw new AuthError('This offer is no longer available.', 409);
    }
    const result = await Repair.updateOne({
      ...dispatchable({ aggregateId: requestId, aggregateVersion: offer.requestVersion }), matchedAt: { $ne: null },
    }, { $addToSet: { declinedBy: mechanicId } }, { session });
    if (!result.matchedCount) throw new AuthError('This request is no longer available.', 409);
    offer.status = 'declined';
    await offer.save({ session });
  });
}
