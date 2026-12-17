# Phase 6 · Mechanic assignment

## Accept a personal offer

`POST /api/v1/requests/:requestId/accept` takes the existing access token as
a bearer token. The dashboard sends the card's `_id` as the request ID
and its separate `offerId` in the body.

```json
{ "offerId": "65a000000000000000000003" }
```

An empty body or `{}` selects the unique offer for the request and the
authenticated mechanic. Clients cannot choose a mechanic, time or status.

A successful first acceptance returns HTTP 200 after the majority commit.

```json
{
  "requestId": "65a000000000000000000001",
  "assignedMechanicId": "65a000000000000000000002",
  "assignedAt": "2026-12-16T10:00:00.000Z",
  "status": "ASSIGNED",
  "version": 2,
  "replayed": false
}
```

A retry by the winner returns 200 with `replayed: true`, the original
assignment time and the current status and version. A retry after service
completion cannot reopen the repair or claim the mechanic again.

| HTTP | Meaning |
| --- | --- |
| 400 | Invalid request ID, offer ID or unexpected fields |
| 401 | Missing or invalid access token |
| 403 | Unverified account, wrong role, incompatible expertise or no matching personal offer |
| 404 | Unknown repair |
| 409 | Another winner, active job, offline session, expired or declined offer, stale version or closed search |
| 503 | Transactions unavailable or commit unconfirmed. Retry the same request and offer. |

Errors follow the existing `{ "error": "..." }` contract. The dashboard
refreshes on success and failure and opens the active repair on success.

## How a winner is decided

1. The existing MongoDB transaction wrapper reads from the primary with
   snapshot isolation and majority write concern. Check the authenticated
   mechanic's offer, ownership, matching completion and version. Recognize a
   previously committed winner before attempting any new reservation.
2. Exclude active legacy jobs. Conditionally set `User.activeRequestId` only
   for a verified mechanic with matching vehicle and service, a live online
   session and no reservation. Profiles without a service list remain
   generalists. Socket opt-in records a private owner and a server deadline.
   Heartbeats renew that deadline once half the configured TTL remains.
   Going offline revokes the session without releasing a job. GPS stays in Redis.
3. Conditionally update `Repair` at the offered version while it is still
   searching, unmatched to any mechanic, and the request, offer and online
   session are unexpired by MongoDB time. Set `mechanic`, `assignedMechanicId`,
   `assignedAt` and increment the version. The existing stored stages
   `requested` and `accepted` map to `SEARCHING` and `ASSIGNED`. The active
   repair index on `mechanic` remains unique.
4. Require the personal offer to change from pending to accepted while
   valid. Insert the unique `request-assigned:<requestId>` outbox event
   in the same transaction. Any failed condition aborts every write.
   The driver retries transient transaction errors with a fresh snapshot
   and retries uncertain commits. The callback performs no external I/O
   beyond the MongoDB transaction.
5. Other offers become unusable through the request status and version.
   The existing outbox worker publishes `REQUEST_ASSIGNED` to
   `mechmitra.requests.v1` keyed by request ID, with payload
   `{ requestId, mechanicId }`. The matching worker checks the committed
   active repair before removing the mechanic from GEO and marking them
   busy. A Redis revision check protects newer sessions. Replays after
   completion are harmless. A fresh online heartbeat can also repair the
   index. Neither worker participates in choosing the winner.

Completion updates the repair and clears only the corresponding reservation
in one transaction. A failed release rolls back completion. Customers can
still cancel only a searching repair. Cancellation competes on the same
repair document and can clear only a reservation for that repair. A stale
cancellation or completion cannot release a later job. Standalone MongoDB
retains the existing legacy flow and cannot accept transactional offers.

## Run and verify

Use the [Phase 5 configuration and startup commands](PHASE5.md#local-startup)
with `DISPATCH_INFRA_ENABLED=true`, a MongoDB replica set and the existing
`MECHANIC_HEARTBEAT_TTL_SECONDS` (default 90). Restart the API, outbox,
matching and notification workers with the updated code. Existing sessions
need a fresh online opt-in after deploying the private session fields.
There are no new dependencies, environment variables or worker processes.

From `backend`, run the following in PowerShell with Docker Desktop running.

```powershell
npm run test:assignment
docker compose up -d --wait --wait-timeout 150 mongo redis
npm run smoke:assignment
```

To additionally exercise the outbox producer and Redis consumer on an
isolated local Kafka broker, run these commands in a separate PowerShell
session in `backend`.

```powershell
$env:KAFKA_EXTERNAL_PORT = "19092"
docker compose -p mechmitra-phase6-test up -d --wait --wait-timeout 150 kafka
npm run smoke:assignment -- --kafka
docker compose -p mechmitra-phase6-test stop kafka
```

The smoke test uses synthetic accounts, the local `mechmitra_phase6_test`
database on port 27018, a private Redis prefix on port 16379 and an
ephemeral HTTP listener. Run one copy at a time. It requires an empty test
outbox and cleans up its own fixtures. The HTTP barrier releases all
contenders together with the API's Redis client disconnected. A deliberate
failure after the outbox insert produces a logged 503 during the rollback test.

## Local verification results

| Scenario | Observed result |
| --- | --- |
| 100 simultaneous mechanics, one request | 1 HTTP 200, 99 HTTP 409, one accepted offer, one reserved mechanic and one assignment event |
| One mechanic, two simultaneous requests | 1 HTTP 200, 1 HTTP 409 and one active reservation |
| Ten simultaneous winner retries | 10 HTTP 200 responses with the same assignment time and no extra event |
| Failed outbox write or failed reservation release | Entire transaction rolled back in each case |
| Injected transient write conflict | Driver retried once and committed one event |
| Concurrent cancellation or decline | Exactly one operation succeeded in each race |
| Dashboard recovery and Kafka delivery | Winner saw the job and loser lost the offer before publication. Kafka delivery then removed the winner from Redis GEO. |

The 42 unit tests, presence, outbox, matching and notification integration
checks, frontend build and lint on the two edited frontend files passed.
These local tests establish the observed concurrency behavior. Production
capacity and failover under sustained load remain unmeasured.

## Files changed for Phase 6

| Files relative to backend | Purpose |
| --- | --- |
| `src/app.js`, `src/routes/repairRoutes.js`, `src/controllers/repairController.js` | Mount the authenticated route and integrate completion and cancellation |
| `src/services/assignment.js` | Validate, reserve, assign, replay and release |
| `src/models/User.js`, `src/models/Repair.js`, `src/models/mechanicProfileSchema.js` | Private reservation and online session, winner ID, shared eligibility checks |
| `src/services/mechanicPresence.js`, `src/services/matchRepair.js`, `src/services/repairOffers.js` | Verify availability, exclude reserved mechanics and update Redis safely |
| `src/services/outboxPublisher.js`, `src/kafka/matchingConsumer.js` | Publish assignment events and consume them after commit |
| `../frontend/src/repairs/useRepairs.js`, `../frontend/src/pages/mechanic/Jobs.jsx` | Connect the existing Accept button, handle errors and refresh |
| `package.json`, `test/assignment.test.js`, `scripts/assignment-smoke.js` | Unit tests and real HTTP concurrency tests |
| `README.md`, `PHASE5.md`, `PHASE6.md` | Document the contract and verification steps |

The existing request offer model, event envelope, authentication, database
transaction wrapper and dashboard layout are reused. [Phase 7](PHASE7.md)
adds assignment socket broadcasts and automated request expiry.
