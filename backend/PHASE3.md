# Phase 3 · Repair creation and delivery

The customer form uses the existing authenticated `POST /api/repairs` endpoint.
MongoDB commits a repair and an immutable event together. The API returns after
commit. An independent worker delivers the event to Kafka. No matching or
notification consumer runs in this phase.

## Run the transactional path

Use Node 20.19+, Docker Desktop and the existing authentication configuration.
From the repository root in PowerShell, start the API with the isolated Phase 1
replica set and default port 3000.

```powershell
cd backend
npm install
docker compose up -d --wait --wait-timeout 150
$env:PORT = "3000"
$env:DISPATCH_INFRA_ENABLED = "true"
$env:MONGODB_URI = "mongodb://127.0.0.1:27018/mechmitra?replicaSet=rs0&directConnection=true"
$env:REDIS_URL = "redis://127.0.0.1:16379"
$env:KAFKA_BROKERS = "127.0.0.1:9092"
npm run infra:topics
npm start
```

The database on 27018 has its own accounts and data. Existing accounts on
27017 remain there. Use a verified test customer from the replica set. For an
existing replica set, use its authenticated URI in both terminals instead.
Never point the API and worker at different databases. See the
[Phase 1 guide](PHASE1.md) before planning any migration.

In a second PowerShell terminal from the repository root, run

```powershell
cd backend
$env:MONGODB_URI = "mongodb://127.0.0.1:27018/mechmitra?replicaSet=rs0&directConnection=true"
$env:KAFKA_BROKERS = "127.0.0.1:9092"
npm run worker:outbox
```

Use `npm run worker:outbox -- --once` to process a single claim and exit.
With [Phase 4](PHASE4.md), a claim covers one creation or a batch of offers.
Ctrl+C or SIGTERM stops new claims and allows an in-flight send to finish, with
a 30-second shutdown deadline. Production requires the Phase 1 MongoDB and
Kafka TLS/authentication settings, pre-provisioned topics, replication factor
at least 3 and minimum ISR at least 2. The worker needs MongoDB and Kafka
access. It does not need Redis or HTTP authentication secrets.

Start the frontend using `cd frontend`, `npm install` and `npm run dev` in
another terminal. Visit http://localhost:5173/request and allow location access.

| Setting | Default | Meaning |
| --- | --- | --- |
| REPAIR_REQUEST_TTL_SECONDS | 120 | Search deadline from creation, 1–86400 seconds |
| OUTBOX_POLL_MS | 1000 | Idle worker polling interval |
| OUTBOX_LEASE_SECONDS | 60 | Claim lifetime, 10–3600 seconds |
| OUTBOX_MAX_RETRY_SECONDS | 60 | Maximum delay between retries |
| KAFKA_EXTERNAL_PORT | 9092 | Compose host port, overridden only for the isolated test broker |

## HTTP contract

Send a verified customer Bearer token, JSON and an `Idempotency-Key` header.
Use a new random UUID per intended submission. Keys are case-sensitive, 1–128
characters, beginning with an ASCII letter or digit. The remaining characters
may also contain periods, underscores, colons and hyphens.

```json
{
  "vehicleType": "Bike",
  "serviceType": "Tyre Puncture",
  "problem": "Tyre Puncture",
  "description": "Rear tyre is flat",
  "preference": "Normal",
  "position": [77.2, 28.6],
  "photos": []
}
```

The existing Bike/Car, Normal/Urgent and service choices apply. For Other,
send the custom text as `problem`. The limit is 120 characters for the problem,
2000 for the optional description and three compressed JPEG data URLs for
photos. Coordinates must be finite numbers in longitude, latitude order within
±180 and ±90. Identity, status and assignment fields are server-owned.

- A committed request returns HTTP 201 with `{"id":"<requestId>"}`. Replaying
  the same normalized payload and key for that customer returns the same 201,
  ID and `Idempotency-Replayed: true`, even after cancellation.
- A changed payload with the same key or a second open request returns 409.
  Invalid input returns 400, unauthenticated requests 401 and unauthorized
  roles 403. If commit cannot be confirmed, retry the identical body and key.
  A 503 does not authorize changing the key.
- The form obtains a fresh GPS sample on first submission and retains the exact
  sample, photos and key in memory for unchanged retries. Edits or a manual
  location refresh start a new attempt. Reloading checks the existing repair.
- `GET /api/repairs/mine` includes `transactionalRepairs` and a derived
  `job.dispatchStatus`. Lowercase `requested` maps to SEARCHING until its
  deadline, then EXPIRED. Accepted and active repair stages map to ASSIGNED.
  Completed, cancelled and expired map to their uppercase equivalents.
  Existing records without a deadline retain their previous behavior.
- A transaction-capable MongoDB uses the outbox even when the full dispatch
  switch is off. With dispatch enabled the API rejects standalone MongoDB.
  With dispatch disabled a standalone installation advertises
  `transactionalRepairs: false` and keeps the original form and single-write
  behavior without events. Phase 3 bodies with `serviceType` receive 503 there.
  Older clients omitting `serviceType` may omit the header. They receive a
  server-generated key and retain the one-open-repair guard. Reliable replay
  requires a client-supplied key. Transaction failures never fall back to a
  nontransactional write.

## Storage and event delivery

`Repair.customer` and `Repair.mechanic` retain the authenticated customer and
assigned mechanic. The original `position` array and the GeoJSON
`location: { type: "Point", coordinates: [longitude, latitude] }` are derived
from one validated input. Assignment sets `assignedAt`. Status changes increment
the aggregate version. Old searches past their deadline are excluded from
existing dashboard and acceptance queries. A replacement transaction closes
the same customer's elapsed search. The [expiry worker](PHASE7.md) uses the
same transaction logic and retains business records. Cancellation, expiry and
completion remove both location fields and the stored photos.

API startup checks for duplicate values before adding missing unique indexes.
Existing unkeyed documents are excluded from the per-customer idempotency index.
Conflicts stop startup for operator review. No automatic dropping, resetting or
rewriting of historical data is performed. Start the API before the first worker.

Kafka topic `mechmitra.requests.v1` uses the string request ID as its key.
The exact v1 envelope is stored in `outboxevents.event` with a unique index on
`event.eventId`. Example payload with synthetic identifiers

```json
{
  "eventId": "request-created:507f1f77bcf86cd799439011",
  "eventType": "REQUEST_CREATED",
  "version": 1,
  "aggregateId": "507f1f77bcf86cd799439011",
  "aggregateVersion": 1,
  "timestamp": "2026-12-16T06:00:00.000Z",
  "correlationId": "c1a9f09b-e34a-484b-a496-2c94d314ce34",
  "payload": { "requestId": "507f1f77bcf86cd799439011" }
}
```

Each worker atomically claims one due pending or abandoned publishing row.
It renews the unique lease every third of its lifetime. Only the current
unexpired owner can settle the claim. KafkaJS uses all in-sync replica
acknowledgements. Failure schedules retries at 1, 2, 4, 8 seconds and so on
up to the configured cap. A broker outage at startup leaves pending rows
intact. The API still accepts writes and reports `checks.kafka: false` on
`/api/health/ready`. Monitor pending age, retry counts and expired leases.

Delivery is at least once. A crash after sending and before marking published
can duplicate an event. Future consumers must deduplicate by event ID, check
aggregate version and re-read current status and expiry before acting on a
delayed event. Phase 4 extends this publisher to include offer events.

## Verification

From `backend` use a separate Compose project and port for synthetic messages.
The smoke test uses `mechmitra_phase3_test` on the Compose replica set. It
removes only its own MongoDB fixtures. Use a dedicated empty test outbox.

```powershell
npm run test:infra
npm run test:presence
npm run test:outbox
docker compose up -d --wait --wait-timeout 150
npm run smoke:infra
npm run smoke:presence
$env:KAFKA_EXTERNAL_PORT = "19092"
docker compose -p mechmitra-phase3-test up -d --wait kafka
npm run smoke:outbox
docker compose -p mechmitra-phase3-test stop kafka
Remove-Item Env:KAFKA_EXTERNAL_PORT
```

The integration test exercises rollback, concurrent retries, ownership,
expired searches, lost claims, renewal during a slow send, a simulated failed
acknowledgement, and an independent worker publishing to a real Kafka consumer.
The simulated failure deliberately logs a warning. For a manual check, stop
only the publisher, submit a test request, verify the pending row, then restart
the publisher and confirm it changes to published with the same event ID.
