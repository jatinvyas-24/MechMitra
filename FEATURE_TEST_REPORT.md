# MechMitra nearby mechanic dispatch audit

**17 December 2026 · Local verification · Production approval withheld**

All four acceptance races produced one winning mechanic. The 100-customer burst delivered 10,000 of 10,000 offers and left no duplicate assignments or missing repairs. However, **P95 notification latency rose to 15.62 seconds** in that burst. The 500-customer workload could not run safely. The single-node results cannot establish production capacity or failover behavior.

| Check | Status | Evidence |
| --- | --- | --- |
| Existing automated backend and frontend tests | PASS | 54 passed, 0 failed, 0 skipped |
| Real infrastructure and existing integration suites | PASS | Infrastructure, presence, outbox, matching, notifications, assignment, synchronization and recovery all passed |
| New browser and concurrency suites | PASS | Two browser passes including an extended recovery pass, plus all four race sizes and multi-job scenarios |
| Load | PASS at 10, 50 and 100 | 160 creates, 160 location acknowledgements, 12,600 offer pairs and 160 uncontended accepts across the three bursts |
| Larger workload | SKIPPED | 500 requested, 425 MiB free at preflight, below the 1 GiB safety threshold. No requests were sent |
| Frontend | PASS build and scoped lint, FAIL full lint | Vite transformed 107 modules. Six unrelated ESLint errors remain |
| Other checks | PASS or unavailable | Dependency resolution, Node script syntax and Git whitespace passed. No project type-check command, backend lint command or separate backend build command was defined |
| Production verification | BLOCKED | No HA staging topology, sustained soak, production-sized dataset or measured latency objective was available |

The browser suite initially stopped at MongoDB connection refusal when Docker Desktop stopped between runs. Restarting the local engine and checking service readiness cleared the blocker. Only the two completed browser executions contribute measurements. No feature-specific correctness failure was reproduced. No runtime, schema, UI or architecture changes were made.

## Scope and environment

This audit covers the nearby-repair flow on the working tree, including the existing uncommitted phases. Results below are from this audit. The earlier Phase 8 baseline is excluded. No production records, remote services, external mailboxes or public geocoding endpoints were used.

- Windows, Node 24.12.0, 12 logical processors and about 7.34 GiB RAM. The client, API, workers, browser and Docker share this host. These are local observations.
- Docker Compose ran a real MongoDB 8.0 single-member replica set on loopback port 27018. Only the dedicated phase test databases were used. No volume, database, collection or pre-existing business record was dropped or reset.
- A separate Compose project, `mechmitra-dispatch-audit`, isolated Apache Kafka 3.9.1 KRaft on 19092 and Redis 7 on 16389. The three standard v1 topics and the GEO keys were private to these containers. This allows the actual event router and Lua scripts to run unchanged. The lab uses fresh Kafka group IDs, a random adapter channel and synthetic JWTs per run. Dedicated smoke tests also use separate Redis prefixes or DB 14. Run the suites serially.
- KafkaJS 2.2.4, Mongoose 9.13.4, node-redis 5.12.5, Socket.IO server/client 4.8.3, adapter 8.3.0 and emitter 5.1.0. React 19.3.0 and Vite 8.2.2 served the existing frontend to two headless Chrome contexts using Playwright Core 1.66.0. Real login and refresh sessions were used for these contexts. Most background clients used short-lived test tokens signed for the real middleware.
- The test-only HTTP process mounts the existing Express app, infrastructure and Socket.IO server on loopback. Workers run in separate Node processes. The harness adds timing, controlled crash points, a pre-handler barrier for acceptance races and local OTP capture. Browser GPS coordinates are simulated. The production entrypoint, real handset sensors, SMTP provider and public map providers are outside this run.

## Existing implementation and execution path

1. The mechanic opts in. The dashboard location session watches GPS, coalesces rapid fixes and sends authenticated `mechanic:online`, `mechanic:location` and `mechanic:offline`. Redis keeps `mechmitra:{presence}:geo`, the `:expires` sorted set and `:mechanic:<id>` hashes. Revision checks fence stale writes. The heartbeat default is 90 s. MongoDB maintains a less frequent availability lease and the authoritative active reservation.
2. `Request.jsx` captures GPS and prepares an idempotency key. The authenticated `POST /api/repairs` validates the customer, form and coordinates, writes a GeoJSON Point in longitude/latitude order and saves the repair plus its stable `REQUEST_CREATED` event in a MongoDB transaction. HTTP 201 follows commit. Stored legacy `requested` corresponds to `SEARCHING`.
3. The publisher atomically leases due rows, publishes with all-replica acknowledgements and only then settles the owned lease. Failure schedules a retry. A crash can repeat delivery. The envelope includes eventId, eventType, version, aggregateId, aggregateVersion, timestamp, correlationId and payload.
4. `mechmitra.requests.v1` is keyed by request ID. The matching group (default `mechmitra.matching.v1`) checks version, assignment and deadline. A 5 km Redis GEO search snapshot is read in pages. Freshness, verified profile, vehicle, service and active work are checked in batches. MongoDB transactions persist unique offers and `REQUEST_OFFERED` outbox rows. Publishing waits for the completed match. There is no nearest-only selection or automatic assignment.
5. `mechmitra.notifications.v1` is keyed by recipient. The notification group (default `mechmitra.notifications.worker.v1`) rechecks availability, batches Redis emission to authenticated mechanic rooms and sends `repair:offered` with offerId, requestId, requestVersion and expiresAt. The dashboard reads `GET /api/repairs/dashboard` and deduplicates by persistent offer ID. Delivery is a hint. Reconnection and REST reads recover missed state.
6. `POST /api/v1/requests/:requestId/accept` checks the personal offer, profile, online lease, request version and expiry. A MongoDB transaction conditionally reserves a free mechanic, updates the still-open, unassigned repair using database time, accepts the offer and saves one `REQUEST_ASSIGNED`. The API maps stored `accepted` to `ASSIGNED`. MongoDB resolves the race. Neither Redis nor Kafka decides the winner.
7. The request consumer applies version and identity checks, updates GEO and sends `repair:assigned` to the owning customer, `repair:confirmed` to the winner and `repair:unavailable` to the other offered mechanics. `GET /api/repairs/mine` and the mechanic dashboard restore the authoritative version. Completion releases the matching reservation. Customer cancellation applies to an open request only. An already assigned job rejects cancellation with 409 and retains its valid reservation.
8. The indexed expiry worker uses the 120 s default deadline and conditional transaction to retain an expired repair and enqueue `REQUEST_EXPIRED`. Affected parties receive `repair:expired`. There is no TTL deletion of business requests.

## Infrastructure and verification matrix

| Area | Expected | Observed |
| --- | --- | --- |
| Dependencies and configuration | Installed packages resolve and invalid settings are rejected | PASS. Both npm dependency trees resolved. Configuration, topic, heartbeat, deadline and group guards were exercised by the Node tests. No production secrets were loaded for the lab. |
| Service health | Transactions, GEO, producer, consumers and sockets work | PASS. A read transaction committed and the health endpoint reported MongoDB, transactions, Redis, Kafka, dispatch and Socket.IO ready. Write transactions ran in the subsequent suites. Readiness and drain checks passed. |
| Topics, workers and scaling | All three topics usable, four workers active, private cross-process delivery | PASS. Creation, notification, assignment, expiry and dead-letter records were exercised. Two API instances received private room events from the external emitter. All four worker roles ran in the browser and race suites. |
| Authentication and regression | Registration gated by verification, login and profile changes for both roles | PASS. HTTP 202 with pending registration and no User, invalid code 400, captured correct code 200, login, profile PATCH and logout 204 for each role. The real customer and partner pages rendered. No public email was sent. |
| Availability | GPS only while online, fresh active mechanics indexed, stale owners fenced | PASS. Real reconnect restarted the watch. Tested stop, denial, superseded sessions, short lease cleanup, concurrent cleanup and renewal, role removal and delayed busy/offline writes. Frontend timer tests covered coalescing and stationary refresh. Three immediate GPS updates advanced the Redis heartbeat without changing the durable online lease. This used a lease comparison and code review. Database write profiling remains open. |
| Creation | Valid 201, no duplicate or partial records | PASS. Form required-field and Other validation, GPS, accurate stored Point, eight concurrent submissions, duplicate keys, changed-body conflict, private fields, forced transaction rollback, claim competition, stale-owner rejection and acknowledged publication were exercised. |
| Matching | All and only eligible recipients, resumable and bounded processing | PASS. The browser cohort matched the exact expected ID set. The larger integration case persisted 107 offers across batches, rejected duplicate pairs, tested interrupted work, parallel replay, stale requests and cancelled outbox rows. |
| Delivery | Rooms isolated, fanout concurrent, delayed and duplicate records safe | PASS. Real two-server delivery and recovery of missed offers, idempotent decline, duplicate Kafka delivery with one rendered card, invalid versions and delayed messages after terminal transitions. Parallelism was checked by the pipeline tests and observed arrival spread. |
| Synchronization | One user, one winner and every losing recipient see the correct version | PASS. One owner received authorized mechanic details, one winner confirmation and nine distinct losers received unavailable hints with no mechanic details. The browser customer was offline during acceptance, recovered, and both pages retained the assignment after reload. The busy mechanic left GEO and received no offer for the next job. |
| Expiration | One outcome at the deadline, retained record | PASS. Two workers, injected rollback, private expiry notifications, replacement transaction, independent worker startup/shutdown and three acceptance races passed. |

## Browser and recipient evidence

The main test seeded 5 customers and 22 mechanics. The two additional signup cases used disposable registrations that were removed before the matching test. The browser supplied a customer fix at longitude 77, latitude 28. For the radius check the test calculated spherical distances using a 6,371 km Earth radius and independently compared Redis GEOPOS longitude and latitude to each expected fix.

| Cohort | Expected offered | Actual offered |
| --- | ---: | ---: |
| 10 online, available Bike and Brake Problem specialists, 0.393, 0.785, 1.178, 1.571, 1.964, 2.356, 2.749, 3.142, 3.534 and 3.927 km | 10 | 10 |
| 3 beyond 5 km at 5.891, 7.854 and 9.818 km | 0 | 0 |
| 2 offline, 2 active on other jobs, 2 stale heartbeat, 2 Car only | 0 | 0 |
| 1 unverified, refused at socket authentication | 0 | 0 |

The test compared the sets of persistent mechanic IDs and socket recipient IDs against the expected ten, without printing personal identifiers. The recovery and matching suites separately checked incompatible service expertise and a previously online account whose verification was revoked. The real UI exercised Bike, Other, missing problem validation, Brake Problem, description, detected location, submit and Accept. Photo encoding and retry behavior were covered by Node tests, not a manual drag and drop. Only one mechanic page and one customer page were rendered. Additional authenticated Socket.IO observers measured the recipients.

| Notification timing in ms | First full browser pass | Pass including worker crash |
| --- | ---: | ---: |
| HTTP ingress to producer acknowledgement | 400.36 | 449.65 |
| Repair createdAt to producer acknowledgement | Not instrumented | 427.59 |
| Acknowledgement to completed matching | 235.94 | 187.03 |
| Matching completion to first / last socket | 189.24 / 195.09 | 258.80 / 261.51 |
| HTTP ingress to first / last socket | 825.54 / 831.39 | 895.48 / 898.19 |
| First to last eligible socket | 5.85 | 2.71 |

These are individual traces from one host. The publisher was measured after Kafka acknowledgement just before marking the outbox published. Matching was measured after the matching service returned. Arrival is receipt by authenticated observers, excluding browser paint. The test blocked external network resources. A duplicate physical offer still left one Accept control.

## Concurrency and atomicity

All rows below used simultaneous authenticated HTTP calls, real persisted offers, and a server barrier that released only after every competitor had arrived. Times include barrier wait. One winner means one matching request, one reservation, one accepted offer and one logical assignment event. MongoDB checks ran after each race.

| Competitors for one request | HTTP 200 | HTTP 409 | Mean ms | P95 ms | P99 ms |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 1 | 1 | 84 | 95 | 95 |
| 10 | 1 | 9 | 176 | 191 | 191 |
| 50 | 1 | 49 | 368 | 393 | 395 |
| 100 | 1 | 99 | 708 | 757 | 758 |

- **PASS A and D.** An independent assignment smoke test also produced 1 HTTP 200 and 99 HTTP 409 responses. Ten simultaneous retries by the winning mechanic returned ten replay responses using the original timestamp and a single event. Completion cleared the reservation and a stale completion could not clear a newer reservation.
- **PASS B.** One mechanic raced two jobs and received 200 and 409. In a separate five-job race the same account won one and received four conflicts. The other four jobs remained open with no partial assignments.
- **PASS C.** Five concurrent customers and 100 connected recipients produced 500 expected pairs. Following the single-mechanic race, 40 attempts by ten contenders for the remaining four jobs produced four winners and 36 conflicts. Five distinct mechanics held five assignments with the original customer mappings.
- **PASS E.** Acceptance versus cancellation and acceptance versus decline each produced one valid transition with matching reservation state. With deadlines 60,000 ms ahead, 1,000 ms past and 5 ms ahead, the observed results were accepted, expired and expired respectively. Each yielded exactly one outcome event and no stray reservation. The boundary winner can change between executions.
- **PASS rollback.** Injected failures within creation, matching, assignment and expiry transactions did not leave partial effects. A failed assignment returned 503 with a pending offer and unassigned request. A transient transaction error retried once and produced one durable assignment.

## Kafka, outages and recovery

| Fault or invariant | Result |
| --- | --- |
| Kafka stopped in the dedicated Compose project | PASS. Six submissions with one key returned 201 for the same ID. A changed payload with that key returned 409. One outbox row remained pending after failed publication. |
| Publisher killed after real acknowledgement and before settlement | PASS. The row stayed in publishing without publishedAt. After lease expiry it was reclaimed, with at least three total attempts including the earlier failed send. Replay had one logical offer effect. |
| Matching worker killed after durable match before offset | PASS. Observed positive lag before restart, one persisted offer, one notification outbox row, only the eligible recipient and final lag zero in both groups. |
| Notification worker rebalance and crash | PASS. Group membership changed 1 → 2 → 1. After the last member was killed an offer accumulated positive lag without delivery. A replacement delivered it and both groups returned to zero lag. |
| Duplicates, ordering and versions | PASS. Duplicate request events did not create duplicate offers. Replayed offer hints may repeat. Already assigned, delayed, expired, duplicate assignment and wrong-version events did not recreate cards or duplicate inbox effects. Ordering is by partition. No global ordering guarantee was assumed. |
| Offsets, retries and dead letters | PASS. Real matching produced a redacted invalid-version record on `mechmitra.dead-letter.v1` with the source offset. Node tests covered bounded retries, notification DLQ, failed handoff, heartbeat loss and revoked batches. Consumers disable auto-commit and commit the next offset after processing or acknowledged DLQ handoff. A DLQ record requires operator action. |
| Redis stopped and restored | PASS. Readiness detected loss and a location update returned UNAVAILABLE. An existing valid offer still committed in MongoDB. The matching worker retried. Reconnected busy mechanic remained outside GEO, a fresh idle mechanic received a new offer and assignment synchronization completed. |
| Backend or client disconnected | PASS. The API restarted on the same port, authenticated reads returned the same ID and version, and new work was delivered. Tested loss of a mechanic transport with a restarted GPS watch, customer offline during acceptance, missed socket recovery and page refresh. |
| Graceful operation | PASS for the tested processes. Readiness changed to 503 during drain. Lab processes exited without unexpected exits or an observed unhandled rejection. Worker stop and restart, disconnect and monitor snapshot ran. Long-duration connection-leak testing remains open. |

The outage and malformed-event tests intentionally produced retry, dead-letter and publish errors. Fresh test groups replay retained synthetic records, including the deliberately invalid event. Some normal starts and rebalances also printed generic Kafka client errors. Node 24 emitted TimeoutNegativeWarning during KafkaJS use. Tests drained successfully, but the current log message does not identify the Kafka cause.

## Security and isolation

- **PASS for the exercised controls.** Missing authentication returned 401. Wrong roles, another mechanic's offer and ineligible accounts were refused. Invalid identity overrides returned 400, unknown repair IDs returned 404, and expired, declined or stale offers returned 409. Tested unverified accounts and expired socket sessions.
- Server-derived rooms ignored attempted client-selected roles, IDs and room joins. Other users could not receive the assignment or read another customer's photos. An unassigned mechanic saw neither structured GPS, photos nor customer identity on the card. A synthetic phone number in the description was masked. These checks cannot guarantee perfect redaction of arbitrary free text.
- Invalid fixes and form payloads were rejected. A 27-call negative-input burst reached HTTP 429 with Retry-After. The socket returned THROTTLED and still allowed going offline. Limits are local to a process. Multi-replica aggregate quotas were not established.
- Lab child output was checked for generated signing values, bearer/JWT patterns and unhandled rejections. No match was observed. A comprehensive privacy or penetration assessment remains outside this test.

## Bounded load and capacity

One burst per size using the existing Node runner. Each authenticated customer submitted one request, all mechanics sent concurrent GPS updates and every mechanic was eligible for every request. After offer drain each mechanic attempted a different job. Contended acceptance is measured separately above. The load test runs API, outbox, matching and notification processes, with a 100 ms publisher poll and a 1 s injection window. It excludes the expiry process, browser paint and public network time. Test assertions compare stored counts, unique recipient pairs, assignment events, reservations, error counts and final lag.

**End-to-end results.** Latencies are mean / P95 / P99, in milliseconds. Notifications are measured from the start of the HTTP call to the first socket hint for each pair.

| Customers | Mechanics | Offer pairs | Create | Accept | GPS acknowledgement | Notification |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 10 | 100 | 243.93 / 259.13 / 259.13 | 127.23 / 127.98 / 127.98 | 46.07 / 52.21 / 52.21 | 1087.04 / 1320.5 / 1320.91 |
| 50 | 50 | 2500 | 744.83 / 786.98 / 792.15 | 585.94 / 613.67 / 614.68 | 197.77 / 245.63 / 249.8 | 5151.36 / 6987.34 / 7095.46 |
| 100 | 100 | 10000 | 1244.7 / 1299.67 / 1301.44 | 843.3 / 906.72 / 915.02 | 350.42 / 467.66 / 532.96 | 11997.55 / 15620.26 / 15855.86 |

**Storage and queueing.** Transaction and ping latencies are mean / P95 / P99 in ms. Transaction timings surround Mongoose transaction execution, including application work and retries. Peak lag is sampled at roughly 250 ms plus probe time. The two values represent matching / notification records. Short peaks can be missed.

| Customers | Create transaction | Accept transaction | Redis PING | Samples | Peak lag | Final lag |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 117.37 / 127.48 / 127.48 | 100.24 / 107.82 / 107.82 | 7.38 / 33.57 / 33.57 | 7 | 6 / 27 | 0 / 0 |
| 50 | 454.49 / 505.2 / 510.57 | 439.32 / 499.53 / 512.77 | 3.47 / 7.64 / 20.46 | 33 | 25 / 50 | 0 / 0 |
| 100 | 741.3 / 875.47 / 929.56 | 670.26 / 726.93 / 768.75 | 3.27 / 4.57 / 86.92 | 72 | 27 / 100 | 0 / 0 |

**Rates.** Create and accept RPS use their own burst completion times. Offers/s uses the entire measured interval through assignment drain. These are short burst rates, with no assertion of a sustainable arrival rate.

| Customers | Create RPS | Accept RPS | Offers/s | Elapsed s | Missing hints | Lost requests | Duplicate assignments | Double bookings |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 37.49 | 76.03 | 48.46 | 2.06 | 0 | 0 | 0 | 0 |
| 50 | 60.86 | 80.2 | 263.33 | 9.49 | 0 | 0 | 0 | 0 |
| 100 | 75.12 | 107.8 | 510.13 | 19.60 | 0 | 0 | 0 | 0 |

**Resource use.** For each Node service the values are average CPU as a percentage of one logical core / sampled peak RSS in MiB. Process sampling ran every 500 ms. The last two columns are end snapshots in MiB. These exclude the browser, load generator and Kafka JVM from per-process CPU totals. The local MongoDB process can include other databases.

| Customers | API | Matching | Notifications | Publisher | Mongo resident | Redis used |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 24.96 / 97.08 | 18.17 / 138.4 | 13.62 / 118.44 | 21.9 / 112.65 | 194 | 1.78 |
| 50 | 27.16 / 144.39 | 36.21 / 150.5 | 19.26 / 125.82 | 24.51 / 111.13 | 187 | 1.78 |
| 100 | 24.55 / 165.77 | 33.08 / 146.98 | 17.46 / 140.14 | 16.82 / 115.43 | 243 | 1.8 |

Across the three completed bursts the observed create, acceptance, GPS and monitoring error rates were **0%**. Missing, unexpected and duplicate physical offers in the load runs were all zero. All runs ended with zero pending or publishing outbox rows. Conflict responses from deliberate contention tests are expected business outcomes and are separate from the uncontended workload.

**500 customers with 10 mechanics were skipped.** The preflight observed only 425 MiB free. The 1 GiB guard is a conservative test-runner choice. No claim is made for 500 concurrent customers, a sustained workload or a 500-by-500 fanout.

## Findings, severity and fixes

| Severity | Finding and evidence | Affected area and action |
| --- | --- | --- |
| Critical | No critical correctness failure reproduced in the exercised cases | The local tests cannot certify multi-node durability or eliminate all race conditions. |
| High | Notification P95 rose from 1.32 s to 6.99 s to 15.62 s as both dimensions increased. At 100 × 100 the last observed hint took 15.93 s. | `src/services/outboxPublisher.js`, `matchRepair.js`, `repairOffers.js` and the worker pipeline. Each customer creates one durable offer and outbox row per eligible mechanic. The publisher handles one claim at a time and coalesces up to 100 offers from a single repair. Profile queue wait, transaction time and acknowledgement time separately before tuning. No specific component was proven to explain all delay. |
| High | Production failover, sustained capacity and the optional 500-user burst remain unverified | Repeat on sized staging infrastructure with replica failover, realistic radius density, polling clients, realistic GPS cadence and long outages. |
| Medium | A read-only equivalent of the outbox claim required a SORT above FETCH and IXSCAN. The chosen index was event type, status and next attempt. It does not provide the full next-attempt and ID sort across both due branches. | `src/models/OutboxEvent.js` and `src/services/outboxPublisher.js`. Compare explain execution statistics with a populated pending and leased backlog. The plan on cleaned collections confirms the sort. The optimal index under load remains unverified. No speculative production index was added. |
| Medium | Dashboard recovery reads all pending, unexpired offers for one mechanic and sorts the filtered cards in memory. Repeated five-second REST polling adds read traffic. | `src/services/repairOffers.js` and `frontend/src/repairs/useRepairs.js`. Measure high-density inbox size and aggregate read load. Consider compatible pagination only if justified. No mechanic-by-mechanic query loop was found in matching. |
| Medium | Limited diagnostic detail for Kafka errors and process-local request limits | `src/kafka/client.js` and dispatch middleware. Retain redaction, add safe error categories and coordinate quotas at the edge for multiple replicas. Investigate timer warnings and group rebalances under deployment runtime versions. |
| Low | Full frontend lint exited 1 | `Navbar.jsx` lines 61 and 72, `profile/AccountInformation.jsx` line 12 and `profile/ProfileShared.jsx` lines 1, 41 and 51. Three effect state updates and three Fast Refresh export findings. Left unchanged under the scope restriction. |

**Correctness fixes.** None were needed for a reproduced application defect. The confirmed gaps were in verification coverage and test isolation. The existing lab did not render the pages, the existing contention test covered one size and several smoke scripts used the development Redis port. The changes below cover these gaps. The regression runs passed against the dedicated endpoints, including a second infrastructure run with the audit flag alone. There is no unresolved functional test failure in the dispatch suites.

**Indexes and work bounds.** The local read-only planner selected `status_1_expiresAt_1` for expiry and `mechanicId_1_status_1_expiresAt_1` for the inbox. The request/recipient pair and event ID are unique. Partial unique indexes protect open customer jobs, active mechanic work and customer idempotency keys. Matching snapshots the radius with GEOSEARCHSTORE, revalidates GEOSEARCH pages and uses batched profile, active-job and prior-offer reads. Inserts are bounded by page size. The Redis snapshot still costs memory proportional to the candidates in the radius. Assignment fanout uses keyset pages. No new database indexes or migrations were applied to application data.

**Limits of regression coverage.** The audit exercised the relevant authentication, verification, profile API, request page, customer assignment view, mechanic dashboard, completion, cancellation and notification paths. It did not exhaustively exercise every unrelated screen, mobile browser, external integration, background tab or production deployment setting. The test process sampled resource usage and checked shutdown. A multi-hour socket and database connection soak, Kafka leader failover, MongoDB elections, Redis failover and prolonged loss beyond retry budgets remain untested.

## Files changed by this audit

Paths below are relative to the repository root. Earlier phase changes already present in the working tree are excluded.

| Files | Change |
| --- | --- |
| `backend/package.json`, `backend/package-lock.json` | Added two audit scripts and Playwright Core as a development-only browser driver. Uses locally installed Chrome. |
| `backend/scripts/audit-flow.js` | Added real browser, signup, controlled GPS, cohort, recipient, privacy, duplicate, reconnect, rebalance, notification crash and stage timing assertions. |
| `backend/scripts/audit-races.js` | Added synchronized real HTTP races, competing customers, retries and durable postconditions. |
| `backend/scripts/dispatch-lab.js`, `backend/scripts/dispatch-child.js` | Extended existing test supervision with loopback API restart, test-only mail capture, expiry worker, barrier, timing, log checks and targeted session cleanup. |
| `backend/scripts/dispatch-load.js` | Added bounded audit bursts, guarded large run, acceptance, RPS, latency percentiles, transaction, Redis, lag and resource measurements and correctness checks. |
| `backend/scripts/infra-smoke.js`, `presence-smoke.js`, `matching-smoke.js`, `notification-smoke.js`, `assignment-smoke.js`, `sync-smoke.js` in the same directory | Select the private Redis endpoint in audit mode. Infrastructure also selects the test Kafka broker. Legacy defaults remain available. |
| `backend/scripts/recovery-smoke.js` | Scope controlled service interruptions to the dedicated Compose project with port checks. |
| `FEATURE_TEST_REPORT.md` | Results, risks and reproduction steps. |

## Deployment decision

**Do not sign off for production on this evidence.** The verified local assignment invariant is strong. The latency under simultaneous high fanout, missing larger run and absence of replicated failover and soak data are material limitations.

1. Establish notification and request latency objectives with the product team. Reproduce the 100 × 100 case and the guarded 500-user case on dedicated staging hardware. Include realistic traffic distributions, mobile connectivity, large backlogs, stale clients and sustained churn. Compare the outbox query plans and profile each stage before changing indexes or worker parallelism.
2. Use a transaction-capable replicated MongoDB deployment, review the existing index preflight, test backups and restore, and verify failover with the existing majority writes. Keep expired business records. Set approved retention and cleanup policies for historical offers, published outbox rows and DLQ data.
3. Use private, authenticated, encrypted connections with managed secrets. Provision the three versioned Kafka topics with replication factor 3, minimum ISR 2 and all-replica acknowledgements. Use a resilient Redis topology supporting GEO, Lua and adapter Pub/Sub. Validate shared Socket.IO keys, exact client origins, transport settings, load-balancer affinity where polling is enabled and reconnect during rolling restarts.
4. Supervise the API and each of `worker:outbox`, `worker:matching`, `worker:notifications` and `worker:expiry`. Use liveness and readiness checks, drain on shutdown and run `monitor:dispatch` in the intended deployment environment. Alert on oldest pending age, lease expiry, lag by partition, DLQ growth, matching and notification latency, stale GEO entries, reconnect rates, transaction retries, memory and worker exits. Test DLQ investigation and safe replay before rollout.

## Reproduce safely

Run PowerShell from the repository root with Node 24, npm, Docker Desktop using Linux containers and locally installed Google Chrome. Use a local development machine with no other jobs using the audit project or test ports. The existing Compose file is in `backend`. On a fresh checkout install dependencies first. The audit itself reused installed dependencies and added only the development browser driver.

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd ls --depth=0
npm.cmd run build
node node_modules/eslint/bin/eslint.js src/repairs src/pages/Request.jsx src/pages/MechanicDashboard.jsx src/pages/mechanic/Jobs.jsx test
npm.cmd run lint
# Full lint has the six unrelated findings listed above.
Set-Location ../backend
npm.cmd ci
npm.cmd ls --depth=0
npm.cmd run test:dispatch
docker compose up -d --wait --wait-timeout 150 mongo
$env:KAFKA_EXTERNAL_PORT = "19092"
$env:REDIS_EXTERNAL_PORT = "16389"
docker compose -p mechmitra-dispatch-audit up -d --wait --wait-timeout 150 kafka redis
docker compose -p mechmitra-dispatch-audit ps
```

Use only the dedicated loopback endpoints. Abort if another application owns those ports. Run these suites one at a time from `backend`. The browser test also needs local port 45173. Synthetic sessions are created inside the test harness. There is no need to run a separate application server. The recovery test deliberately stops and restarts only the specified local test broker and cache.

```powershell
npm.cmd run smoke:infra -- --audit
npm.cmd run smoke:presence -- --audit
npm.cmd run smoke:outbox -- --audit
npm.cmd run smoke:matching -- --audit
npm.cmd run smoke:notifications -- --audit
npm.cmd run smoke:assignment -- --audit --kafka
npm.cmd run smoke:sync -- --audit
npm.cmd run smoke:recovery -- --audit
npm.cmd run audit:races
npm.cmd run audit:flow
foreach ($n in 10,50,100) {
  npm.cmd run load:dispatch -- --audit --burst=$n --waves=1 --mechanics=$n --gap-ms=1000
  if ($LASTEXITCODE -ne 0) { throw "Load test failed" }
}
# Optional only on a host with sufficient memory. Check the skip count.
npm.cmd run load:dispatch -- --audit --burst=500 --waves=1 --mechanics=10 --gap-ms=1000
```

The runners print stage timings as `FLOW_MS`, HTTP races as JSON and workload results as `LOAD_RESULT`. Group IDs change per run and retained test records may increase cold startup work. The lab checks that its outbox is empty. If a previous process was interrupted, inspect only its isolated fixtures before repeating. Do not reset shared storage.

The following read-only query planner probe runs in `backend` after the load suite. It explains the equivalent read portion of a claim without modifying a row.

```powershell
@'
const {default:mongoose}=await import('mongoose')
const conn=await mongoose.createConnection('mongodb://127.0.0.1:27018/mechmitra_phase8_load?replicaSet=rs0&directConnection=true',{serverSelectionTimeoutMS:4000}).asPromise()
const now=new Date()
const mechanicId=new mongoose.Types.ObjectId()
const types=['REQUEST_CREATED','REQUEST_OFFERED','REQUEST_ASSIGNED','REQUEST_EXPIRED']
const queries={
  outboxevents:conn.db.collection('outboxevents').find({'event.eventType':{$in:types},$or:[{status:'pending',nextAttemptAt:{$lte:now}},{status:'publishing',leaseUntil:{$lte:now}}]}).sort({nextAttemptAt:1,_id:1}).limit(1),
  requestoffers:conn.db.collection('requestoffers').find({mechanicId,status:'pending',expiresAt:{$gt:now}}),
  repairs:conn.db.collection('repairs').find({status:'requested',mechanic:null,assignedMechanicId:null,assignedAt:null,expiresAt:{$lte:now}}).hint({status:1,expiresAt:1}).sort({expiresAt:1}).limit(100)
}
for(const [name,query] of Object.entries(queries)){
  const result=await query.explain('queryPlanner')
  console.log(name,JSON.stringify(result.queryPlanner.winningPlan).match(/"(?:stage|indexName)":"[^"]+"/g))
}
await conn.close()
'@ | node --input-type=module
```

Confirm cleanup of the dedicated test collections and stop the temporary services. The audit observed **zero remaining documents in all eleven test databases**, an empty Redis keyspace and zero mechanics in GEO. Each of the three topics had three partitions with a leader and one in-sync replica per partition. Both dedicated containers were confirmed stopped. The isolated Kafka volume retains synthetic test records under broker retention. The MongoDB service and all volumes were left intact.

```powershell
@'
const {default:mongoose} = await import('mongoose')
const conn = await mongoose.createConnection('mongodb://127.0.0.1:27018/mechmitra_phase8_audit?replicaSet=rs0&directConnection=true').asPromise()
for (const phase of ['1_check','2_test','3_test','4_test','5_test','6_test','7_test','8_races','8_audit','8_load','8_recovery']) {
  const db = conn.client.db('mechmitra_phase' + phase)
  const counts = await Promise.all((await db.collections()).map(c => c.countDocuments()))
  console.log(phase, counts.reduce((a,b) => a+b,0))
}
await conn.close()
'@ | node --input-type=module
docker compose -p mechmitra-dispatch-audit exec -T redis redis-cli INFO keyspace
docker compose -p mechmitra-dispatch-audit stop kafka redis
docker compose -p mechmitra-dispatch-audit ps -a
```
