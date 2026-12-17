# MechMitra dispatch infrastructure

The Express API and Socket.IO share one HTTP server. The default configuration keeps
existing REST clients and standalone MongoDB installations working. Enable the
dispatch dependencies explicitly when the replica set, Redis and Kafka are available.
No worker subscribes or publishes business events during server startup.

## Local setup

Use the existing backend npm project, Node.js 20.19+ and Docker Compose with Linux
containers. From the repository root in PowerShell, run

```powershell
cd backend
npm install
npm run test:infra
docker compose config --quiet
docker compose up -d --wait --wait-timeout 150
docker compose ps
npm run smoke:infra
```

The Compose project is `mechmitra-infra`. All published ports bind to loopback.

| Service | Host endpoint | Container endpoint | Storage |
| --- | --- | --- | --- |
| Kafka, one KRaft broker and controller | 127.0.0.1:9092 | kafka:29092 | kafka_data |
| Redis | 127.0.0.1:16379 | redis:6379 | Disposable |
| MongoDB, single-member rs0 | 127.0.0.1:27018 | mongo:27017 | mongo_rs_data and mongo_rs_config |

The internal Kafka controller uses port 9093. Keep the local cluster ID stable
across restarts. Redis on host port 6379 and MongoDB on 27017 remain independent.
The Mongo container initializes rs0 only when its own data directory has no replica
set configuration. Its health check waits for a writable primary. Replication
factor 1 and minimum ISR 1 are for local testing only.

### Start an isolated API session

Use a separate PowerShell terminal in `backend` with the existing authentication
secrets in `.env`. For a fresh checkout, follow the README setup first. Leave an
existing `.env` intact. The following overrides apply to the current shell only.

```powershell
$env:PORT = "3100"
$env:DISPATCH_INFRA_ENABLED = "true"
$env:MONGODB_URI = "mongodb://127.0.0.1:27018/mechmitra?replicaSet=rs0&directConnection=true"
$env:REDIS_URL = "redis://127.0.0.1:16379"
$env:KAFKA_BROKERS = "127.0.0.1:9092"
npm run infra:topics
npm start
```

The isolated MongoDB volume starts empty. Existing accounts in the standalone
database remain there. For an existing transaction-capable deployment use its
own connection string and credentials, omit the local MongoDB URI override, and
start only Kafka and Redis with `docker compose up -d --wait kafka redis`.
Use the appropriate advertised replica member names for the application network.
`directConnection=true` is specific to the single-member local Docker example.

### Check and stop

From another PowerShell terminal in `backend`, run

```powershell
Invoke-RestMethod http://127.0.0.1:3100/api/health
Invoke-RestMethod http://127.0.0.1:3100/api/health/ready | ConvertTo-Json
docker compose exec kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server kafka:29092 --list
docker compose exec redis redis-cli ping
docker compose exec mongo mongosh --quiet --eval "db.hello().isWritablePrimary"
```

The original health response stays unchanged. Readiness checks MongoDB,
configured Redis and the HTTP/Socket.IO listener. Since Phase 3 an unavailable
broker is reported as `checks.kafka: false` while the API can still commit
requests. Disabled Kafka and Redis are reported as disabled.
A standalone MongoDB can serve the original API with `transactions: false` only
when dispatch infrastructure is disabled. Enabled startup rejects an incompatible
topology. The [Phase 3 worker](PHASE3.md) checks the Kafka topics before publishing.

On Node 24.12, KafkaJS 2.2.4 issued a `TimeoutNegativeWarning` from its internal
request queue during local verification. The warning remains visible. Check the
command exit code and readiness response to confirm that connections succeeded.

Use Ctrl+C in the API terminal to drain connections. SIGTERM uses the same
shutdown path with a 15-second deadline. Use `docker compose stop` to stop
the local stack while retaining the volumes. Close the override terminal to
resume the regular configuration. Never delete volumes to resolve a cluster ID
or replica configuration conflict.

## Configuration

| Variable | Local value or purpose |
| --- | --- |
| NODE_ENV | Set production to enforce secure connections and replication settings when enabled. |
| DISPATCH_INFRA_ENABLED | false by default. Set true for the full infrastructure checks. |
| PORT, CLIENT_ORIGIN | 3000 and http://localhost:5173 by default. Socket.IO uses the same origin. |
| MONGODB_URI | Existing URI, or the isolated rs0 URI above. |
| REDIS_URL | redis://127.0.0.1:16379 when enabled locally |
| KAFKA_BROKERS | Comma-separated host:port seeds. Use 127.0.0.1:9092 on the host. |
| KAFKA_CLIENT_ID | mechmitra-api |
| KAFKA_TOPIC_PARTITIONS | 3 on creation. Readiness checks this minimum. |
| KAFKA_REPLICATION_FACTOR | 1 locally, at least 3 in production |
| KAFKA_MIN_IN_SYNC_REPLICAS | 1 locally, at least 2 in production |
| KAFKA_SSL | false locally, true for SASL and production |
| KAFKA_SASL_MECHANISM | Empty locally. Supported values are plain, scram-sha-256 and scram-sha-512. |
| KAFKA_SASL_USERNAME, KAFKA_SASL_PASSWORD | Inject both from managed secrets when using SASL. |

Continue using the existing access, refresh and reset secrets and JWT lifetimes.
Never commit credentials. For production use a private network, HTTPS/WSS,
authenticated TLS MongoDB and Redis (`rediss://`), and TLS/SASL Kafka.
Provision topics with a separate authorized identity using `npm run infra:topics`.
This command needs only `DISPATCH_INFRA_ENABLED=true`, `NODE_ENV` and Kafka settings.
The production API and publisher need topic metadata and describe-config
permissions. The Phase 3 publisher also needs producer permissions. Local
development creates missing topics on startup.
The provisioner never deletes or rewrites topics. Investigate incompatible
partition counts, ISR or replication with the cluster operator. KafkaJS and Redis
limit connection retries. A supervisor should restart unhealthy processes after
dependencies recover. This setup has no production load or availability guarantee.

### MongoDB data safety

The API only inspects topology using the MongoDB hello command. It never runs
replica-set administration on the configured database. The optional Compose
replica set uses separate Docker volumes. Before converting a standalone server,
obtain approval, verify a restorable backup, schedule downtime, and rehearse
on a separate restored copy. Follow the
[MongoDB conversion procedure](https://www.mongodb.com/docs/manual/tutorial/convert-standalone-to-replica-set/).
Verify authentication, member discovery, a committed transaction and application
reads before switching the URI. Retain the original deployment for rollback.

## Interfaces for later phases

The REST identity and verified mechanic profile are reused. Connect Socket.IO
using the same origin and `auth: { token: accessToken }` or a Bearer authorization
header. The server validates the token, loads the verified account, joins
`user:<id>` and, when eligible, `mechanic:<id>`, and disconnects at expiry.
Reconnect with a fresh token. Clients cannot select their identity or rooms.
There are no dispatch event listeners or emitters in this phase.

Kafka contracts in `src/kafka/events.js` validate an exact v1 envelope with
`eventId`, `eventType`, `version`, `aggregateId`, `aggregateVersion`, `timestamp`,
`correlationId` and `payload`. Supply a stable event ID and correlation ID.
Use a nonnegative integer aggregate version and an ISO UTC timestamp with
milliseconds. For business events the aggregate ID equals the request ID.

| Topic | Event | Key | Payload fields |
| --- | --- | --- | --- |
| mechmitra.requests.v1 | REQUEST_CREATED, REQUEST_EXPIRED | requestId | requestId |
| mechmitra.requests.v1 | REQUEST_ASSIGNED | requestId | requestId, mechanicId |
| mechmitra.notifications.v1 | REQUEST_OFFERED | recipientId | requestId, recipientId, offerId |
| mechmitra.dead-letter.v1 | DEAD_LETTER diagnostic | eventId | sourceTopic, sourcePartition, sourceOffset (decimal string), errorCode |

The producer requires all in-sync replica acknowledgements. Keep IDs stable on
retries and deduplicate business effects durably. Ordering is per partition.
Future workers instantiate `createEventConsumer` with a group, topic and
handler, call `start()` and await `disconnect()` on shutdown. Handler success
permits committing the next offset. Failure leaves the message uncommitted.
The caller owns crash handling and should use the supplied heartbeat for long
processing. No automatic dead-letter forwarding is installed.

## Compatibility audit

- `User.emailVerified` and embedded `mechanicProfile` identify an eligible mechanic.
  Workshop, service area and Bike/Car eligibility already exist. There is no
  dedicated durable reservation field.
- `MechanicPresence` stores longitude then latitude with a 90-second expiry.
  Existing MongoDB presence, dashboard polling and filtering remain in place.
- `/api/repairs` uses `Repair.customer`, `mechanic`, `position`, `vehicleType`,
  `problem` and `preference`. The existing stages run from requested to accepted,
  on_the_way, arrived, repairing and completed, with cancelled as an alternative.
  The existing partial unique indexes and assignment path are unchanged.
  Later phases need explicit expiry, event versioning, offers and outbox storage.
- The older `/api/service-requests` resource uses the separate `ServiceRequest`
  model and requested, confirmed, in_progress, completed and cancelled statuses.
  It has no assigned mechanic or authenticated owner field. It is unchanged.
- `npm run test:infra` exercises validation, contracts, commit behavior, health and
  real Socket.IO clients with an isolated account lookup. `npm run smoke:infra`
  targets only the Compose loopback ports. It commits a read-only MongoDB
  transaction, provisions and checks topics, pings Redis
  and checks HTTP readiness and draining. It publishes no business records.
