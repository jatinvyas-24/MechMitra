import { Emitter } from '@socket.io/redis-emitter';

export const userRoom = (id) => 'user:' + id;
export const mechanicRoom = (id) => 'mechanic:' + id;

// Emitter.emit() only reports that it queued the packet. Give it a Redis
// pipeline and await all PUBLISH replies together before committing Kafka.
export async function emitOffers(redis, key, offers) {
  if (!offers.length) return;
  const pipeline = redis.multi();
  const emitter = new Emitter(pipeline, { key });
  for (const offer of offers) {
    emitter.to(mechanicRoom(offer.mechanicId)).emit('repair:offered', {
      offerId: String(offer._id), requestId: String(offer.requestId),
      requestVersion: offer.requestVersion, expiresAt: offer.expiresAt.toISOString(),
    });
  }
  await pipeline.execAsPipeline();
}

// All rooms in a page are queued before the first Redis round trip. Only
// the customer's own packet can include the assigned mechanic's contact.
export async function emitRepairState(redis, key, hint, { customer, winner, mechanic, others }) {
  const pipeline = redis.multi();
  const emitter = new Emitter(pipeline, { key });
  if (customer) {
    const room = emitter.to(userRoom(customer));
    if (winner) {
      room.emit('repair:assigned', { ...hint, mechanic });
      emitter.to(mechanicRoom(winner)).emit('repair:confirmed', hint);
    } else {
      room.emit('repair:expired', hint);
    }
  }
  for (const id of others) {
    emitter.to(mechanicRoom(id)).emit(winner ? 'repair:unavailable' : 'repair:expired', hint);
  }
  await pipeline.execAsPipeline();
}
