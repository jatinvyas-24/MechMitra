# Phase 8 · Dispatch reliability and performance

These are local observations from December 16, 2026. Production readiness remains **unverified**. The tests used a single MongoDB replica-set member, a single Kafka KRaft broker, and a disposable Redis server. The results establish behavior under the listed conditions only.

## Scenario results

| Exercise | Observed result |
| --- | --- |
| Simultaneous distinct customers | Accepted all HTTP creations in the load table, including bursts of 20 |
| Duplicate submissions | Six concurrent retries during a broker outage returned 201 with the same request ID. One repair and one creation outbox row survived. Reusing the key with changed details returned 409. The previous eight-way idempotency test also passed. |
| Eligibility and privacy | One eligible mechanic received the offer. The distant, offline, stale, reserved, wrong vehicle, wrong expertise and unverified mechanics received none. A customer and a distant mechanic attempting to join the recipient's room received no offer. |
| Large matching result | 107 eligible recipients matched across bounded batches. Invalid Kafka input went to the dead-letter topic. |
| Assignment | 100 HTTP contenders produced one 200, 99 conflicts, one reservation, one accepted offer and one assignment event. Ten winner retries returned the original assignment. One mechanic racing for two jobs received one 200 and one 409. |
| Authorization | Missing token returned 401. Wrong role, unverified account and foreign or absent offer returned 403. Invalid, expired and fabricated Socket.IO credentials could not join. |
| Broker outage | Stopped the isolated broker, attempted a real send and observed a pending event with no publication timestamp. A later acknowledged send used the same event ID. |
| Publisher crash | Terminated the child process after Kafka acknowledged the send and before MongoDB settlement. The restarted publisher reclaimed the expired lease and replayed the event. |
| Consumer crash | Terminated the matching process after it committed the offer transaction, before it committed the Kafka offset. The group had uncommitted work. Restarting with the same group returned lag to zero with one durable offer and one recipient event. |
| Redis outage | Stopped Redis, observed failed readiness and an unavailable location acknowledgement. Acceptance still committed in MongoDB. After Redis restarted, a reconnect and fresh opt-in restored availability for an idle mechanic. The winner remained outside GEO. |
| Socket loss and duplicate events | Two API instances delivered private assignment and expiry packets. Reconnect refreshed REST state. Duplicate and wrong-version events produced no extra inbox entries or assignment packets. |
| Expiration | Two workers expired one search once. Acceptance won before the deadline. Expiration won after the deadline and in the 5 ms boundary run. Each had one outcome event. The business record remained. |
| Earlier features | Health and drain checks, legacy availability, request creation and validation, recovery, decline, cancellation, repair progress, completion, reservation release and rollback passed. |
| Overload behavior | Bursts of invalid creation requests produced HTTP 429 with Retry-After. Excess GPS traffic received THROTTLED. Offline remained usable. The original presence test caught an overly restrictive shared budget. Separating opt-in and fix budgets restored reconnect behavior. |

All 54 Node tests and the infrastructure, presence, outbox, matching, notification, assignment, synchronization and recovery integration scripts passed on their final runs. The frontend production build and targeted repair page, dashboard, hook and test lint passed. Full frontend lint reported six pre-existing errors in untouched files. Navbar.jsx lines 61 and 72 and AccountInformation.jsx line 12 trigger the effect rule. ProfileShared.jsx lines 1, 41 and 51 trigger the Fast Refresh export rule. No unrelated UI edits were made.

## Measurements

The load generator opens real authenticated Socket.IO connections and sends all customer POSTs in a wave simultaneously. The API, outbox publisher, matching consumer and notification consumer run in separate Node processes. Every online mechanic is eligible for each request. The test counts unique request/recipient pairs and checks the corresponding records, outbox settlements and consumer offsets. It uses small requests without photos. It does not simulate browser rendering, WAN latency or manual user interaction.

Each mechanic sends an initial GPS fix before measurement and another location packet every 20 seconds starting at the first wave. GPS times exclude the initial opt-in. API timing runs from the client call through reading the JSON response. Notification timing runs from that same call until the real recipient's first Socket.IO packet. Percentiles use the nearest rank. The reported rates use the scheduled window for submissions and elapsed time including drain for deliveries.

The host was a Windows laptop with a Ryzen 5 5600H, 12 logical processors, about 7.34 GiB visible memory and Node 24.12.0. The Compose services were MongoDB 8.0 (rs0), Kafka 3.9.1 with three partitions per topic and Redis 7. The test used a 10-second outbox lease, a 120-second request deadline and the poll intervals below. No other workload was intentionally generated during each sample. The API harness binds the real Express app and authenticated Socket.IO server to loopback. The workers use the application's normal entry points.

| Run | Concurrent POSTs × waves | Gap | Mechanics | Poll | Window | Requests/s | GPS updates | Delivered / expected | Deliveries/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 4 × 5 | 5s | 20 | 100 ms | 25s | 0.8 | 40 | 400 / 400 | 15.93 |
| B | 12 × 9 | 5s | 40 | 100 ms | 45s | 2.4 | 120 | 4320 / 4320 | 95.72 |
| C | 20 × 10 | 2.5s | 40 | 100 ms | 25s | 8 | 80 | 8000 / 8000 | 318.88 |
| D | 12 × 9 | 5s | 40 | 1000 ms | 45s | 2.4 | 120 | 4320 / 4320 | 95.53 |

All latencies below are milliseconds. Lag is sampled about every 250 ms, in records, summed across partitions per group. A peak between samples may be higher.

| Run | Create p50 / p95 / p99 | GPS p50 / p95 / p99 | Offer p50 / p95 / p99 | Peak lag, matching / notifications | Ending lag | Samples |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 75.04 / 171.88 / 186.31 | 50.2 / 93.04 / 99.04 | 371.71 / 650.05 / 682.12 | 4 / 20 | 0 / 0 | 94 |
| B | 86.21 / 244.42 / 244.98 | 92.75 / 132.77 / 133.14 | 625.29 / 1072.28 / 1279.53 | 8 / 40 | 0 / 0 | 170 |
| C | 126.38 / 295.44 / 301.11 | 154.14 / 180.87 / 216.81 | 1086.41 / 1788.8 / 2018.61 | 13 / 40 | 0 / 0 | 93 |
| D | 81.43 / 261.04 / 264.39 | 77.77 / 119.75 / 147.17 | 1252.83 / 1768.85 / 1877.61 | 7 / 40 | 0 / 0 | 170 |

Across all four runs, 436 HTTP creations, 360 GPS acknowledgements and 17,040 expected offers had zero observed failures (0%). There were zero missing, unexpected or duplicate live packets during measurement. Each run finished with zero pending or publishing events. Deliberate failure injection, validation errors, expected conflicts and startup replay of old test messages are outside these load windows.

**Measured capacity.** Run C sustained the largest tested input of eight requests per second for 25 seconds, producing 318.88 deliveries per second with a 1.79-second p95. This is a short, finite test with 40 recipients per request. The maximum sustainable rate remains unknown. Runs B and D used the same input shape. With a 100 ms poll, offer p95 was 1072.28 ms versus 1768.85 ms at the application default of 1000 ms. A shorter interval increases idle database polling. Validate that tradeoff with production-like traffic before changing the deployment setting. Each configuration was sampled once.

**Resource observations.** Each Node column shows average CPU as a percentage of one logical core followed by peak sampled RSS in MiB. The child processes reported CPU time and RSS every 500 ms. MongoDB resident memory and Redis used memory are end-of-run readings in MiB. The MongoDB container was shared with other local test databases. Broker, Docker VM and load-generator CPU and memory are outside the Node measurements.

| Run | API | Matching | Notification | Outbox | MongoDB | Redis |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 3.98% / 131.5 | 4.66% / 138.1 | 4.61% / 137.13 | 4.98% / 113.01 | 211 | 1.75 |
| B | 5.43% / 141.95 | 7.96% / 152.81 | 6.75% / 147.49 | 7.23% / 119.71 | 205 | 1.74 |
| C | 13.45% / 148.59 | 19.99% / 188.64 | 16.63% / 203.78 | 14.82% / 137.17 | 199 | 1.81 |
| D | 5.25% / 135.47 | 8.57% / 124.57 | 6.53% / 124.26 | 6.39% / 92.2 | 235 | 1.75 |

## Reliability changes

- Matching processes up to three different Kafka partitions at a time. A given partition retains ordered processing and manual commits. Both consumer groups retain bounded per-record or per-batch retries (five attempts by default, maximum ten) with capped exponential delays and acknowledged dead-letter publishing. A failed dead-letter publish cannot advance the offset. KafkaJS has four bounded retries. The outbox continues rescheduling durable work with a capped backoff so a long outage does not discard a request.
- The API checks authenticated account IDs before reading large bodies on create and accept. Dispatch rejects positions beyond the supported GEO latitude range. Existing ownership and MongoDB transaction checks still determine eligibility.
- Each API instance has bounded per-account token buckets. Creation allows a burst of 24 with 24 tokens per minute, acceptance 60 with 60 per minute, and GPS 8 with 12 per minute. Initial opt-ins have a separate budget of 12 per minute. Online messages on an already active session use the GPS budget. Each bucket tracks at most 50,000 accounts and evicts the least recently accessed entry at capacity. These are local overload limits. Use an ingress-wide policy for aggregate limits across replicas.
- Added indexes for delivery backlog age `{ status: 1, createdAt: 1 }` on outbox events and recent dashboard notifications `{ userId: 1, createdAt: -1 }`. Local explain plans selected both, and the expiry scan selected the existing status/deadline index. Keep existing unique indexes for offers, event IDs, customer idempotency and active reservations. No data resets or TTL deletion.
- The API outputs minute-level JSON latency histograms by operation and outcome and flushes on shutdown. Bucket counts are per interval, with an overflow bucket. No payloads, tokens, GPS coordinates or account identifiers are logged. Consumers and workers emit structured retry, lease and dead-letter records.
- Run `npm run monitor:dispatch` in `backend` for a read-only JSON snapshot of per-partition lag, high offsets on the dead-letter topic, pending/publishing counts, oldest outbox age, GEO cardinality and Redis memory. Missing commits start at the lowest retained offset. Alert on sustained positive lag, rising dead-letter offsets, consumer exits, failed health probes, growing outbox age and elevated 429/5xx rates. Correlate the oldest pending event and processing lag with the search deadline. High offsets are cumulative and do not by themselves indicate unresolved failures.

## Repeat the checks

Use Node 24 and Docker Desktop. Existing dependencies suffice. From `backend`, use PowerShell in a dedicated terminal.

```powershell
docker compose up -d --wait --wait-timeout 150 mongo redis
$env:KAFKA_EXTERNAL_PORT = "19092"
$env:REDIS_EXTERNAL_PORT = "16389"
docker compose -p mechmitra-phase8-test up -d --wait --wait-timeout 150 kafka redis
npm run test:dispatch
npm run smoke:recovery
npm run load:dispatch
npm run load:dispatch -- --burst=12 --waves=9 --mechanics=40
npm run load:dispatch -- --burst=20 --waves=10 --gap-ms=2500 --mechanics=40
npm run load:dispatch -- --burst=12 --waves=9 --mechanics=40 --poll-ms=1000
npm run smoke:infra -- --test-broker
npm run smoke:presence
npm run smoke:outbox
npm run smoke:matching
npm run smoke:notifications
npm run smoke:assignment -- --kafka
npm run smoke:sync
docker compose -p mechmitra-phase8-test stop kafka redis
```

Use the listed order on an isolated broker. Do not run concurrent copies. The recovery script deliberately stops and starts only the named test project's Kafka and Redis containers, verifies their bound ports, and kills only its own two instrumented worker children. Recovery and load use synthetic accounts, dedicated databases `mechmitra_phase8_recovery` and `mechmitra_phase8_load` on loopback port 27018, Redis on 16389 and Kafka on 19092. Earlier smoke scripts use their existing separate databases and namespaces on 27018 and 16379. Use empty test outboxes. Scripts remove their own fixtures. Kafka retains synthetic records, so later consumer groups can replay older test events during startup.

From `frontend`, verify the build and lint.

```powershell
npm run build
npx --no-install eslint src/repairs src/pages/Request.jsx src/pages/MechanicDashboard.jsx src/pages/mechanic/Jobs.jsx test
npm run lint
```

## Deployment requirements and limits

Keep the [Phase 7 process layout and environment](PHASE7.md#configuration-and-startup). Use a transaction-capable, replicated MongoDB deployment, majority writes, private authenticated Redis, HTTPS and authenticated Socket.IO, and private Kafka with TLS/SASL, replication factor at least three, minimum ISR at least two and all-replica acknowledgements. Provision topics and verify indexes before rollout. Share the configured Socket.IO key and stable group IDs across worker replicas. Use supervised restarts with backoff, graceful draining, secret management, centralized logs, dashboards, alerts and a reviewed dead-letter replay procedure. Verify failover and backups in staging. Check API readiness at `/api/health/ready`. Kafka health can be degraded while requests are still accepted into MongoDB.

The local tests did not establish maximum throughput, sustained peak behavior, multi-node failover, massive concurrent reconnects, production TLS overhead or full browser/account regression coverage. Redis loss requires fresh location opt-ins. Events that exceed the consumer retry budget reach the dead-letter topic and require investigation and safe replay while relevant. Offline clients recover by REST. KafkaJS emitted a Node timeout warning during local runs. Delivery and offset assertions still passed. Validate the client/runtime combination in staging. There is no production readiness sign-off.

## Phase 8 file map

| Files under backend | Change |
| --- | --- |
| `compose.yaml`, `package.json`, `scripts/infra-smoke.js` | Isolated test ports and repeatable commands |
| `src/middleware/dispatchLimits.js`, `src/routes/repairRoutes.js`, `src/sockets/mechanicPresence.js`, `src/services/repairRequest.js`, `src/controllers/repairController.js` | Limits and validation |
| `src/models/Notification.js`, `src/models/OutboxEvent.js` | Dashboard and monitoring indexes |
| `src/kafka/consumer.js`, `src/kafka/matchingConsumer.js`, `src/kafka/notificationConsumer.js`, `src/workers/outbox.js`, `src/workers/expiry.js` | Partition concurrency and structured retry reporting |
| `src/server.js`, `src/services/dispatchMetrics.js`, `src/services/dispatchMonitor.js`, `scripts/dispatch-monitor.js` | API histograms and operator snapshot |
| `scripts/dispatch-lab.js`, `scripts/dispatch-child.js`, `scripts/recovery-smoke.js`, `scripts/dispatch-load.js`, `test/reliability.test.js` | Process isolation, real failure scenarios, load tests and unit checks |
| `README.md`, `PHASE8.md` | Commands, results and limits |
