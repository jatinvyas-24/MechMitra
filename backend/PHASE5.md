# Phase 5 · Concurrent repair offer notifications

MongoDB owns the offer list. Kafka carries one event per recipient. The
notification worker sends hints through Redis to authenticated Socket.IO
servers. The existing mechanic dashboard reads the current list over HTTP.
This phase adds no automatic assignment, acceptance transaction, browser
background push or customer tracking.

## Local startup

Run `npm install` in `backend` to install the two new packages,
`@socket.io/redis-adapter` and `@socket.io/redis-emitter`. Use the existing
frontend installation. In `backend/.env` keep your authentication settings
and use the same database, Redis instance, Socket.IO key and Kafka brokers
for the API and the relevant workers. These local settings use the isolated
Compose replica set. A standalone database on port 27017 stays separate.

```dotenv
DISPATCH_INFRA_ENABLED=true
MONGODB_URI=mongodb://127.0.0.1:27018/mechmitra?replicaSet=rs0&directConnection=true
KAFKA_BROKERS=127.0.0.1:9092
REDIS_URL=redis://127.0.0.1:16379
SOCKET_REDIS_KEY=mechmitra.socket.v1
MECHANIC_HEARTBEAT_TTL_SECONDS=90
MATCHING_RADIUS_KM=5
NOTIFICATION_GROUP_ID=mechmitra.notifications.worker.v1
NOTIFICATION_BATCH_SIZE=100
NOTIFICATION_MAX_ATTEMPTS=5
```

From `backend`, start local infrastructure and the API.

```powershell
docker compose up -d --wait --wait-timeout 150
npm run infra:topics
npm start
```

Run each long-lived process in its own terminal.

| Directory | Command |
| --- | --- |
| backend | `npm run worker:outbox` |
| backend | `npm run worker:matching` |
| backend | `npm run worker:notifications` |
| frontend | `npm run dev` |

Use the [Phase 1 infrastructure settings](PHASE1.md) for production.
Keep the Redis Pub/Sub key unique per deployment. Redis database numbers
alone do not isolate channels. Each API instance uses its command connection
and a dedicated subscriber. Route HTTP polling requests for a Socket.IO
session to the same instance and allow WebSocket upgrades. The worker only
requires access to MongoDB, Kafka and Redis. Supervise both consumers and
restart on nonzero exit.

## Kafka and Socket.IO contracts

- The dedicated notification group subscribes to `mechmitra.notifications.v1`
  from the earliest retained record on its first startup. Replicas share this
  group. Up to three partitions per worker run concurrently. Each partition
  processes pages of 1–500 records, with 100 by default.
- Input is the [Phase 4 v1 envelope](PHASE4.md#storage-and-event-contracts)
  with `eventType=REQUEST_OFFERED`, key `recipientId`, `aggregateId=requestId`,
  the request version and payload `{requestId, recipientId, offerId}`.
- The worker verifies the stored tuple, pending state, Redis availability,
  heartbeat, verification, vehicle and service compatibility, absence of an
  active job, completed matching, request status, version, assignment, declines
  and both deadlines. It skips stale records. It queues all ready rooms for
  the page in one Redis pipeline and awaits publication before committing the
  next Kafka offset. A publish acknowledgement cannot guarantee browser receipt.
- Transient failures retry with fresh reads, exponential backoff from 250 ms
  to 4 seconds and 1–10 total attempts. Invalid events and exhausted retries
  use the existing `DEAD_LETTER` contract on `mechmitra.dead-letter.v1`.
  IDs are `dead-letter:notifications:<partition>:<offset>`. Failed DLQ writes
  leave offsets uncommitted. Monitor consumer lag and notification DLQ alerts.
- The existing Socket.IO handshake validates the JWT and verified MongoDB user.
  The server joins `user:<accountId>` for authenticated accounts and
  `mechanic:<accountId>` for mechanic profiles. Client-supplied role, room and
  identity claims have no effect. Token expiry disconnects the socket.
- The server-to-client event `repair:offered` goes only to the stored mechanic's
  room. Its full payload looks like this.

```json
{
  "offerId": "507f1f77bcf86cd799439012",
  "requestId": "507f1f77bcf86cd799439011",
  "requestVersion": 1,
  "expiresAt": "2026-12-16T10:15:00.000Z"
}
```

## Dashboard and actions

With dispatch enabled, authenticated `GET /api/repairs/dashboard` returns
`incoming` from the signed-in mechanic's active offers when available and
free. Each card contains `_id` (request ID), `offerId`, `requestVersion`,
`vehicleType`, `problem`, `description`, `preference`, `distanceKm`,
`createdAt` and `expiresAt`. The API rounds distance to 0.1 km. Customer
identity, contact fields, photos and coordinates are excluded. The preview
masks common phone numbers, email addresses, links and coordinate pairs and
limits free text to 300 characters. Arbitrary personal details typed into
prose can still appear.

The dashboard refreshes on initial load, connection, successful online
registration, reconnect, visibility changes and hints. Existing visible-tab
polling every five seconds recovers missed messages. Bursts coalesce and the
list deduplicates by persistent offer ID. A local timer removes expired cards
even during an outage. A duplicate hint can never create a card by itself.

`POST /api/repairs/:requestId/decline` accepts `{"offerId":"<offerId>"}`.
The server checks the current account and updates its offer and the request's
decline list together. A repeated decline returns 204. Invalid identifiers
return 400 and unavailable or foreign offers return 409. Persistent cards
use the [Phase 6 acceptance endpoint](PHASE6.md). The legacy acceptance
path returns 409 in dispatch mode. With dispatch disabled the existing proximity-based
dashboard and legacy responses remain available.

## Verification

From `backend`, use the isolated broker below with port 19092 free. The smoke
test uses the dedicated `mechmitra_phase5_test` database with an empty outbox,
Redis database 14 with random test keys, and unique channels and groups. It
cleans up its MongoDB fixtures and presence keys.

```powershell
npm run test:notifications
docker compose up -d --wait --wait-timeout 150 mongo redis
$env:KAFKA_EXTERNAL_PORT = "19092"
docker compose -p mechmitra-phase5-test up -d --wait --wait-timeout 150 kafka
npm run smoke:notifications
docker compose -p mechmitra-phase5-test stop kafka
Remove-Item Env:KAFKA_EXTERNAL_PORT
```

The smoke test connects real clients to two Socket.IO servers, matches a
repair, publishes offers, exercises the Kafka consumer and checks private
delivery, spoofed joins, recovery, duplicate events, declined offers, revoked
verification, assignment, stale versions, expiry and cancellation. Run
`npm run build` from `frontend` to check the dashboard bundle.

For a manual check, go online in two separate verified mechanic sessions
with compatible service and vehicle profiles. Allow GPS and submit a repair
from a third customer session within the matching radius. Check both inboxes.
Decline on one device and refresh both. Only that mechanic's card should
disappear. Reconnect the other device while the request is open and verify
that exactly one card returns. This check requires the same replica set for
all three accounts.

## Phase 5 file map

| Area | Changed paths |
| --- | --- |
| Setup and guides | `backend/package.json`, `backend/package-lock.json`, `backend/.env.example`, `backend/README.md`, `backend/PHASE4.md`, `backend/PHASE5.md` |
| API and Redis adapter | `backend/src/config/infrastructure.js`, `backend/src/config/redis.js`, `backend/src/config/socket.js`, `backend/src/infrastructure.js`, `backend/src/server.js` |
| Kafka and worker lifecycle | `backend/src/kafka/consumer.js`, `backend/src/kafka/notificationConsumer.js`, `backend/src/workers/dispatchWorker.js`, `backend/src/workers/matching.js`, `backend/src/workers/notifications.js` |
| Eligibility, delivery and recovery | `backend/src/services/nearbyMechanics.js`, `backend/src/services/repairOffers.js`, `backend/src/sockets/offerEvents.js`, `backend/src/controllers/repairController.js` |
| Dashboard | `frontend/src/pages/mechanic/Jobs.jsx`, `frontend/src/repairs/offerInbox.js`, `frontend/src/repairs/useAvailability.js`, `frontend/src/repairs/useRepairs.js` |
| Tests | `backend/test/notifications.test.js`, `backend/scripts/notification-smoke.js`, `frontend/test/offers.test.js` |
