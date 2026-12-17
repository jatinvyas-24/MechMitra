import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { withTransaction } from '../config/database.js';
import { defaultRequestSeconds } from '../config/infrastructure.js';
import { expireSearch } from './repairExpiry.js';
import { createEvent } from '../kafka/events.js';
import Repair, { validPosition } from '../models/Repair.js';
import OutboxEvent from '../models/OutboxEvent.js';
import User from '../models/User.js';
import { supportedServices as services, supportedVehicles } from '../models/mechanicProfileSchema.js';
import { AuthError } from './authService.js';

const allowed = new Set(['vehicleType', 'preference', 'problem', 'serviceType', 'description', 'position', 'photos']);

function check(valid, message, status = 400) {
  if (!valid) throw new AuthError(message, status);
}

export function parseRepair(body, key, { dispatch = true } = {}) {
  check(body && typeof body === 'object' && !Array.isArray(body)
    && Object.keys(body).every((field) => allowed.has(field)), 'Invalid repair fields.');
  // Pre-Phase 3 clients sent only a free-text problem and no idempotency header.
  if (key === undefined && !Object.hasOwn(body, 'serviceType')) key = randomUUID();
  check(typeof key === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(key), 'Invalid Idempotency-Key.');
  const { vehicleType, preference, position, photos = [] } = body;
  check(supportedVehicles.includes(vehicleType), 'Choose Bike or Car.');
  check(['Normal', 'Urgent'].includes(preference), 'Select a service preference.');
  check(validPosition(position), 'A valid location is required.');
  check(!dispatch || Math.abs(position[1]) <= 85.05112878, 'Nearby service is unavailable at this latitude.');
  check(typeof body.problem === 'string', 'Specify your problem.');
  const problem = body.problem.trim();
  check(problem.length > 0 && problem.length <= 120 && problem !== 'Other', 'Specify your problem in up to 120 characters.');
  const { serviceType = services.includes(problem) ? problem : 'Other' } = body;
  check(services.includes(serviceType) && (serviceType === 'Other' || serviceType === problem), 'Invalid service type.');
  const description = body.description ?? '';
  check(typeof description === 'string' && description.trim().length <= 2000, 'Use up to 2000 characters for the description.');
  check(Array.isArray(photos) && photos.length <= 3 && photos.every((image) =>
    typeof image === 'string' && image.length <= 1400000 && image.startsWith('data:image/jpeg;base64,/9j/')
    && /^[A-Za-z0-9+/]+={0,2}$/.test(image.slice(23))), 'Upload up to three valid photos.');

  const fields = { vehicleType, preference, serviceType, problem, description: description.trim(), position, photos };
  const requestHash = createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  return {
    ...fields, photoCount: photos.length, location: { type: 'Point', coordinates: position },
    idempotencyKey: key, requestHash,
  };
}

async function replay(customer, fields, session) {
  const query = Repair.findOne({ customer, idempotencyKey: fields.idempotencyKey }).select('_id requestHash').lean();
  const prior = await (session ? query.session(session) : query.readConcern('majority'));
  if (!prior) return null;
  check(prior.requestHash === fields.requestHash, 'This idempotency key was already used for different repair details.', 409);
  return { id: String(prior._id), replayed: true };
}

export async function submitRepair(customer, fields, { requestSeconds = defaultRequestSeconds, standalone = false } = {}) {
  const _id = new mongoose.Types.ObjectId();
  const id = _id.toString();
  const createdAt = new Date();
  const repair = { ...fields, _id, customer, status: 'requested', version: 1, createdAt };

  try {
    // Only an explicitly non-dispatch, standalone installation uses the old
    // single-write API. An error in a transaction can never select this path.
    if (standalone) {
      const prior = await replay(customer, fields);
      if (prior) return prior;
      await Repair.create(repair);
      return { id, replayed: false };
    }

    const event = createEvent({
      eventId: 'request-created:' + id, eventType: 'REQUEST_CREATED', timestamp: createdAt.toISOString(),
      aggregateId: id, aggregateVersion: repair.version, correlationId: randomUUID(), payload: { requestId: id },
    });
    repair.expiresAt = new Date(createdAt.getTime() + requestSeconds * 1000);
    return await withTransaction(async (session) => {
      const eligible = await User.exists({ _id: customer, emailVerified: true, mechanicProfile: null }).session(session);
      check(eligible, 'Only verified customers can request service.', 403);
      const prior = await replay(customer, fields, session);
      if (prior) return prior;

      // Release only this customer's elapsed search before a replacement.
      // A transaction rollback also rolls back this change.
      await expireSearch(session, { customer });
      await Repair.create([repair], { session });
      await OutboxEvent.create([{ event }], { session });
      return { id, replayed: false };
    });
  } catch (error) {
    if (error instanceof AuthError) throw error;
    // Concurrent transactions can race on either unique index. Resolve the
    // winner outside the aborted transaction, scoped to the same customer.
    if (error.code === 11000) {
      const prior = await replay(customer, fields);
      if (prior) return prior;
      if (error.keyPattern?.customer) throw new AuthError('You already have an open repair. Refresh to see it.', 409);
    }
    throw new AuthError('Could not confirm your repair. Retry with the same request details.', 503);
  }
}
