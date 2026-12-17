# Phase 4 · Nearby mechanic matching

The matching worker consumes repair creation events and writes durable offers.
The existing outbox worker publishes those offers to Kafka. Matching never sets
a winner. [Phase 5](PHASE5.md) adds socket delivery and dashboard recovery
from persistent offers when dispatch is enabled.

## Run locally

Use the existing Node installation and dependencies. For a fresh checkout run
`npm ci` from `backend`. Configure the following in the same `backend/.env` used
by all three processes. Keep the existing authentication settings. These
loopback addresses use the isolated Compose replica set. Data on port 27017
remains separate. For an existing replica set use its URI consistently.

```dotenv
DISPATCH_INFRA_ENABLED=true
MONGODB_URI=mongodb://127.0.0.1:27018/mechmitra?replicaSet=rs0&directConnection=true
REDIS_URL=redis://127.0.0.1:16379
KAFKA_BROKERS=127.0.0.1:9092
MECHANIC_HEARTBEAT_TTL_SECONDS=90
MATCHING_GROUP_ID=mechmitra.matching.v1
MATCHING_RADIUS_KM=5
MATCHING_BATCH_SIZE=100
MATCHING_MAX_ATTEMPTS=5
```

From `backend` start the infrastructure and API.

```powershell
docker compose up -d --wait --wait-timeout 150
npm run infra:topics
npm start
```

Start `npm run worker:outbox` and `npm run worker:matching` in separate
terminals from `backend`. Use the same group for every matching replica. A new
group starts at the earliest retained records. The worker requires a writable
MongoDB replica set, Redis with GEOSEARCH and a healthy Kafka cluster. It
preflights indexes, checks the Kafka topics and drains on Ctrl+C or SIGTERM.
Use a supervisor to restart after a nonzero exit. In production use the
[Phase 1 security and topic provisioning settings](PHASE1.md).

## Selection

1. Read the authoritative repair by ID and event version. It must be
   `requested`, unassigned, unmatched and unexpired by MongoDB server time.
   A missing, stale, closed or finished request has no further work.
2. Use the GeoJSON point in longitude, latitude order. One `GEOSEARCHSTORE`
   snapshots the full configured radius in Redis. There is no nearest-only
   limit or radius expansion. `ZRANGE` reads stable pages of 1–500 IDs.
   A short page fails the attempt. A temporary snapshot uses memory proportional
   to the local candidate count, expires after 120 seconds without a page read
   and is unlinked on exit.
3. A single Lua call per page checks Phase 2 ownership, available state, both
   server timestamps and the expiry score against Redis time. A bounded
   `GEOSEARCH` on current GEO scores excludes mechanics who moved out of range.
   HTTP-only, offline, busy and stale presence never qualify.
4. Bulk reads require a verified email, a mechanic profile, compatible
   `vehicleTypes` and service expertise. They exclude the customer, mechanics
   in `declinedBy`, existing offers and mechanics with a repair in `accepted`,
   `on_the_way`, `arrived` or `repairing`.
5. Each MongoDB transaction rechecks the request, updates its private
   `offerCount`, inserts all new offers and matching outbox rows, and checks
   expiry again. Writing the request makes cancellation or assignment conflict
   with a stale transaction. The final page sets private `matchedAt`, including
   zero matches. Business status, version and assignment stay unchanged.
6. A retry takes a fresh radius snapshot and skips recorded pairs. A completed
   request is never rematched on replay. Presence is checked at selection time
   and mechanics remain unreserved. The outbox waits for completion and rechecks request
   state, version, deadline and declines. It marks obsolete rows `superseded`
   and sends up to 100 ready records for one request per Kafka batch.
   Only acknowledged records become `published`. Delivery is at least once.

### Service expertise

Existing signup and authenticated `PATCH /api/auth/mechanic-profile` accept
an optional `mechanicProfile.serviceTypes` alongside the usual mobile number,
workshop, service area and vehicle types. An omitted field preserves the stored
selection on update. Profiles without a selection are treated as generalists.
An explicit list must be nonempty, unique and use the repair form's service
names. For example, `["Tyre Puncture", "Brake Problem"]` qualifies only for
those two categories. `Other` is its own service. The UI is unchanged.

## Storage and event contracts

| Collection | Index | Purpose |
| --- | --- | --- |
| requestoffers | `{requestId:1, mechanicId:1}` unique | One durable offer per pair |
| requestoffers | `{mechanicId:1, status:1, expiresAt:1}` | Per-mechanic pending offer lookup |
| outboxevents | `{ "event.aggregateId":1, "event.eventType":1, status:1, nextAttemptAt:1 }` | Claim sibling events in batches |

The existing unique `event.eventId`, due/lease and active-mechanic indexes
remain in use. API and matching worker startup add missing indexes after
duplicate checks. No TTL index deletes business records. An offer stores
its ID, request ID and version, mechanic ID, deadline, status and timestamps.
A pending offer is useful only while its parent search is still active.

All events use the existing v1 envelope with `eventId`, `eventType`, `version`,
`aggregateId`, `aggregateVersion`, ISO `timestamp`, `correlationId` and `payload`.
Offer events inherit request ID, version and correlation ID. No contact data,
coordinates, raw input or photos are published.

| Event | Kafka topic | Key | Payload |
| --- | --- | --- | --- |
| REQUEST_CREATED | mechmitra.requests.v1 | requestId | `{requestId}` |
| REQUEST_OFFERED | mechmitra.notifications.v1 | recipientId | `{requestId, recipientId, offerId}` |
| DEAD_LETTER | mechmitra.dead-letter.v1 | eventId | `{sourceTopic, sourcePartition, sourceOffset, errorCode}` |

Offer event IDs follow `request-offered:<requestId>:<mechanicId>`.
Dead-letter IDs follow `dead-letter:matching:<partition>:<offset>`. Offsets
are decimal strings. The consumer disables automatic commits. It commits the
next offset only after durable completion, a verified no-op or an acknowledged
dead letter. Invalid envelopes, keys, request IDs, service data or unsupported
coordinates go to the DLQ. Infrastructure errors retry in place for 1–10
configured total attempts with exponential delays from 250 ms to 4 seconds.
Kafka membership failures and failed DLQ writes propagate without committing.

Alert on `ALERT matching dead letter`, DLQ volume, consumer lag and pending
outbox age. Use the source partition and offset to investigate while the source
record is retained. After correcting a dependency failure, replay the original
valid creation event with its request ID key while the search remains active.
A consumer must recheck current state before acting on delayed offers.

## Verification

From `backend`, use a dedicated Kafka broker for synthetic messages. The smoke
test uses only the local replica set database `mechmitra_phase4_test`, a random
Redis prefix, fresh consumer groups and the broker on port 19092. Start with
an empty test outbox. The script cleans up its own database rows and Redis keys.

```powershell
npm run test:matching
docker compose up -d --wait --wait-timeout 150 mongo redis
$env:KAFKA_EXTERNAL_PORT = "19092"
docker compose -p mechmitra-phase4-test up -d --wait --wait-timeout 150 kafka
npm run smoke:matching
docker compose -p mechmitra-phase4-test stop kafka
Remove-Item Env:KAFKA_EXTERNAL_PORT
```

The smoke test checks 107 eligible mechanics with pages of 15, incompatible and
stale mechanics, movement, expiry between pages, rollback and concurrent replay,
a duplicate event, dead-letter delivery, actual committed offsets, an interrupted
offer publication and all recipient keys. The simulated outage and invalid
record generate expected warnings. Production capacity remains untested.
Regression commands are `npm run test:infra`, `npm run test:presence`,
`npm run test:outbox`, `npm run smoke:presence` and, with the isolated broker
running, `npm run smoke:outbox`.

## Phase 4 file map

All paths start in `backend/`.

| Area | Files and changes |
| --- | --- |
| Worker | `src/workers/matching.js` starts and drains the worker. `src/kafka/matchingConsumer.js` handles retries, heartbeats and DLQ. `src/kafka/consumer.js` adds an optional malformed-record handler. |
| Selection | `src/services/nearbyMechanics.js` pages Redis GEO. `src/services/mechanicPresence.js` shares the prefix and Redis clock. `src/services/matchRepair.js` checks eligibility and persists each batch. |
| Storage | `src/models/Repair.js` adds progress and state checks. `src/models/RequestOffer.js` defines offers. `src/models/OutboxEvent.js` adds a batch lookup index and superseded state. `src/config/repairIndexes.js` preflights and installs offer indexes. |
| Expertise | `src/models/mechanicProfileSchema.js`, `src/controllers/authController.js` and `src/services/repairRequest.js` share supported services and validate optional expertise. |
| Publication | `src/services/outboxPublisher.js` claims and filters batches. `src/kafka/producer.js` sends recipient-keyed records together. |
| Configuration | `src/config/infrastructure.js`, `.env.example` and `package.json` supply worker settings and commands. |
| Tests and guides | `test/matching.test.js`, `scripts/matching-smoke.js`, `README.md`, `PHASE3.md` and `PHASE4.md` cover verification and operation. |
