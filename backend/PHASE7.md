# Phase 7 · Assignment synchronization and request expiration

## Configuration and startup

Use the [existing dispatch configuration](PHASE5.md#local-startup), including a
MongoDB replica set and `DISPATCH_INFRA_ENABLED=true`. The API, matching
worker and notification worker must share the Redis URL and `SOCKET_REDIS_KEY`.
The expiry worker needs only the MongoDB connection and its polling settings.
No additional packages or Kafka topics are required.

| Setting in backend/.env | Default | Effect |
| --- | --- | --- |
| REPAIR_REQUEST_TTL_SECONDS | 120 | Search duration for new transactional requests, 1–86400 seconds |
| EXPIRY_POLL_MS | 1000 | Idle worker interval, 1–60000 ms |
| EXPIRY_BATCH_SIZE | 100 | Maximum candidates per scan, 1–500 |

An explicit older value such as 900 still overrides the default. Existing
records retain their deadlines. Legacy requests without a deadline are skipped.

From `backend`, start local infrastructure and provision the existing topics.

```powershell
docker compose up -d --wait --wait-timeout 150
npm run infra:topics
```

Run each service in a separate terminal. Restart existing processes after
deploying this code. All instances in the matching group must run the new
handler because each partition has one consumer at a time.

| Directory | Command | Responsibility |
| --- | --- | --- |
| backend | `npm start` | Authenticated REST endpoints and Socket.IO rooms |
| backend | `npm run worker:outbox` | Publish committed events, including expiration |
| backend | `npm run worker:matching` | Match new requests and synchronize assignment and expiration |
| backend | `npm run worker:notifications` | Existing incoming offer notifications |
| backend | `npm run worker:expiry` | Scan due requests, update state and write expiration events |
| frontend | `npm run dev` | Customer request page and mechanic dashboard |

`npm run worker:expiry -- --once` processes one bounded batch and exits.

## State transitions

The worker scans the existing non-TTL index `{ status: 1, expiresAt: 1 }`
with a database time bound, oldest first. Each candidate gets an independent
transaction with the expected request ID and version. Up to eight transactions
run concurrently. A failed pass backs off and retries. The next scan recovers
due work after a restart.

The existing acceptance transaction requires an unassigned search with
`expiresAt > $$NOW`. Expiration requires the same unassigned search with
`expiresAt <= $$NOW`. Both update the same repair and increment its version.
MongoDB retries transaction conflicts with a new snapshot. Only one outcome
can commit. The expiration transaction keeps the repair, removes stored photos
and coordinates, and inserts the expiration outbox event. Replacement creation
uses this same operation for the customer's elapsed search. A failed outbox
insert rolls back expiration. Pending offers become unusable through the
request state, deadline and version.

The existing matching consumer verifies the persisted event, request version,
status and winner before delivery. It removes the winner from Redis GEO and
marks the mechanic busy. A revision check prevents a delayed location update
from restoring availability. Subsequent heartbeats check the reservation and
active job. Redis availability never determines a transaction winner.

## Event contracts

Both Kafka events use `mechmitra.requests.v1` keyed by request ID. The
existing v1 envelope includes `eventId`, `eventType`, `version`,
`aggregateId`, `aggregateVersion`, `timestamp`, `correlationId` and `payload`.
The aggregate version is the committed transition version.

| Type | Stable event ID | Payload |
| --- | --- | --- |
| REQUEST_ASSIGNED | `request-assigned:<requestId>` | `{ requestId, mechanicId }` |
| REQUEST_EXPIRED | `request-expired:<requestId>` | `{ requestId }` |

Every Socket.IO packet below contains `{ eventId, requestId, requestVersion }`.
Only the customer's assignment packet adds contact information. The existing
authenticated server creates rooms from the access token and account.

| Event | Recipient | Additional fields |
| --- | --- | --- |
| `repair:assigned` | Request owner's user room | `mechanic: { _id, name, mobileNumber }` from the authorized profile |
| `repair:confirmed` | Winning mechanic | None |
| `repair:unavailable` | Every other mechanic with a personal offer | None |
| `repair:expired` | Request owner and every offered mechanic | None |

The consumer enumerates persisted offers by the indexed request and mechanic
pair. It queues all rooms in a bounded page into one Redis pipeline, with
the owner and winner in the first page. No mechanic waits for another's
response. The consumer checks the Kafka heartbeat between pages. Once all
pages succeed, a transaction marks the outbox row synchronized and saves
inbox notifications for the owner and, for assignments, the winner. Offset
commit follows successful processing or acknowledged dead-letter delivery.

Socket delivery is best effort. A crash before the marker commits can repeat
hints. Both clients use stable event IDs and versions and refresh on connect
and reconnect. A closed card disappears immediately even if the refresh is
slow. The customer reads `GET /api/repairs/mine` and the mechanic reads
`GET /api/repairs/dashboard`. Both responses expose `realtimeRepairs` when
dispatch is enabled. Existing polling remains available if a packet is missed.
Offline dashboards receive updates without activating GPS.

## Verification

Run these commands in a separate PowerShell session from `backend` with Docker
Desktop running. Use the dedicated test broker on port 19092.

```powershell
npm run test:sync
docker compose up -d --wait --wait-timeout 150 mongo redis
$env:KAFKA_EXTERNAL_PORT = "19092"
docker compose -p mechmitra-phase7-test up -d --wait --wait-timeout 150 kafka
npm run smoke:sync
docker compose -p mechmitra-phase7-test stop kafka
```

The integration test uses the local `mechmitra_phase7_test` database on
port 27018, an isolated Redis namespace on port 16379, synthetic accounts
and two HTTP/Socket.IO listeners. Run one copy at a time with an empty test
outbox. It cleans up its own fixtures. The test checks private delivery across
servers, multi-page fanout, a held GPS fix, duplicate and incorrect versions,
reconnect recovery, indexed scans, two competing workers, transaction rollback,
replacement, the worker process, and acceptance on both sides of the deadline.

For a manual check, sign in as a customer and two nearby eligible mechanics
in separate sessions. Go online, create a request and accept it from one
dashboard. Confirm that the customer sees the assigned mechanic, the winner
has an active repair and the other card disappears. Reconnect the other
dashboard and verify it stays absent. With another customer, leave a request
unanswered through its deadline. Verify the expiry message, removed offers
and retained expired repair with one expiration event.

## Changed files

| Files relative to backend | Purpose |
| --- | --- |
| `.env.example`, `package.json`, `src/config/infrastructure.js` | Request duration, worker configuration and commands |
| `src/services/repairExpiry.js`, `src/workers/expiry.js`, `src/services/repairRequest.js` | Indexed expiration and transactional replacement |
| `src/models/OutboxEvent.js`, `src/services/outboxPublisher.js`, `src/kafka/matchingConsumer.js` | Persist delivery progress, publish expirations and consume outcomes |
| `src/services/repairSync.js`, `src/services/mechanicPresence.js`, `src/sockets/offerEvents.js` | Authorize and deliver updates and protect GEO membership |
| `src/controllers/repairController.js` | Advertise real-time dispatch to both clients |
| `../frontend/src/repairs/repairSync.js`, `../frontend/src/repairs/repairSocket.js`, `../frontend/src/repairs/useRepairs.js`, `../frontend/src/repairs/useAvailability.js` | Shared socket lifecycle, version checks and recovery |
| `../frontend/src/repairs/CustomerRepair.jsx`, `../frontend/src/pages/MechanicDashboard.jsx` | Assignment status and dashboard notices |
| `test/repairSync.test.js`, `../frontend/test/repairSync.test.js`, `scripts/sync-smoke.js`, `test/assignment.test.js`, `scripts/assignment-smoke.js` | New tests, updated presence behavior and test notification cleanup |
| `README.md`, `PHASE3.md`, `PHASE6.md`, `PHASE7.md` | Setup, contracts and test instructions |
