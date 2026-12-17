# Phase 2 · Mechanic availability

The existing dashboard switch controls one location session per tab. The browser
starts GPS only after opt-in. It remembers a successful opt-in for that account in
the current tab. Offline, logout and permission denial stop the watch. Reconnecting
discards pending fixes and waits for a new one. Only the latest fix is kept.

## Run locally

Use the existing backend authentication settings. The following PowerShell
overrides apply to one terminal and leave the existing MongoDB URI intact.
From the repository root, run

```powershell
cd backend
npm install
docker compose up -d --wait redis
$env:MECHANIC_PRESENCE_ENABLED = "true"
$env:REDIS_URL = "redis://127.0.0.1:16379"
$env:MECHANIC_HEARTBEAT_TTL_SECONDS = "90"
npm start
```

In a second terminal from the repository root, run

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 and sign in as a verified mechanic. Use the API's
`CLIENT_ORIGIN` and frontend `VITE_API_BASE_URL` if your ports differ. The
browser requires HTTPS outside localhost. GPS and timers may pause in background
tabs, causing availability to expire. The next fresh updates restore it.

- `DISPATCH_INFRA_ENABLED=true` also enables presence using the full
  [Phase 1 stack](PHASE1.md). The separate switch only needs Redis.
- Both switches default to false to preserve existing installations. This keeps
  the old HTTP and MongoDB presence flow. With Redis enabled, a Redis outage
  never switches the dashboard to MongoDB writes. Failed updates retry on a
  fresh fix and the API probes the connection again after bounded retries.
- The heartbeat TTL accepts 45–600 seconds and defaults to 90. A fresh fix
  serves as both a location update and a heartbeat. The client coalesces GPS
  changes for 20 seconds and requests a new fix when the watcher is quiet.
- Production requires the secure origins, private network and authenticated
  TLS connections described in Phase 1. Redis needs permission for the presence
  keys and Lua scripts. The GEO index is disposable. MongoDB remains authoritative
  for mechanic eligibility and active repairs.

## Socket.IO contract

Use the API origin, default namespace and `auth: { token: accessToken }`.
The existing JWT verifier and verified account lookup supply the identity and
token expiry. A client cannot specify another mechanic. The dashboard uses
acknowledgements and refreshes authorization through the existing authenticated
REST flow when the server closes an expired session.

| Client event | Payload | Successful acknowledgement |
| --- | --- | --- |
| `mechanic:online` | Fresh fix | `{ ok: true, availability: "available" or "busy", heartbeatSeconds: 90 }` |
| `mechanic:location` | Newer fix from the owning socket | Same as online |
| `mechanic:offline` | `{}` | `{ ok: true, availability: "offline" }` |

Example fix, with a placeholder timestamp to replace with the actual GPS sample time

```js
const fix = {
  longitude: position.coords.longitude,
  latitude: position.coords.latitude,
  accuracy: position.coords.accuracy,
  timestamp: Math.trunc(position.timestamp),
};
const result = await socket.timeout(6000).emitWithAck("mechanic:online", fix);
```

These four fields are required and numeric. Longitude is within ±180, latitude
within Redis GEO's ±85.05112878, accuracy is above zero and at most 250 metres,
and device time is integer Unix milliseconds from 45 seconds ago to 10 seconds
ahead of server time. No extra fields are accepted. Heartbeat deadlines are
based on Redis time.

A failure returns `{ ok: false, code }`.

| Code | Client behavior |
| --- | --- |
| `INVALID_FIX`, `STALE_FIX` | Obtain a newer valid sample. |
| `THROTTLED`, `CONFLICT`, `UNAVAILABLE` | Retry with the next fix while opted in. |
| `EXPIRED` | The lease is gone. Send a new online event with a fresh fix if still opted in. |
| `OFFLINE`, `FORBIDDEN`, `REPLACED`, `DISABLED` | Stop the watch. Require a fresh opt-in after resolving the cause. |

Only an explicit online event can acquire a lease. A newer online session can
replace the previous one. An older socket cannot refresh or delete its successor.
A disconnect releases the owning lease. If the network or Redis prevents this,
expiry bounds how long the record stays eligible.

## Redis storage

All keys share the `{presence}` hash tag. Identifiers are authenticated MongoDB
user IDs. Positions are private and should never be included in logs.

| Key | Type and contents |
| --- | --- |
| `mechmitra:{presence}:geo` | GEO sorted set, longitude then latitude, available mechanics only |
| `mechmitra:{presence}:expires` | Sorted set, user ID scored by expiry in Redis Unix milliseconds |
| `mechmitra:{presence}:mechanic:<id>` | Expiring hash with owner, revision, availability, longitude, latitude, accuracy, timestamp, heartbeatAt and lastLocationAt |

The server reads the record revision before checking the verified mechanic
profile and active repair statuses. Lua compares that revision before updating
the hash, deadline and GEO membership together. An offline transition removes
coordinates and leaves a short-lived revision. A busy transition removes GEO
membership while retaining the existing assigned customer's limited access
during `on_the_way`. After completion only a fresh, authorized update can restore
availability. No GPS history or new tracking endpoint is created.

Every ten seconds a bounded Lua sweep selects and removes expired members in
one atomic operation. A refreshed deadline cannot be removed by a stale scan.
GEO members have no individual TTL. Always check the live hash and its
`available` status before using an indexed member. An expired hash is ignored
immediately even between sweeps. Older HTTP clients lack device accuracy and
capture time. Their existing dashboard API still works, but their `legacy`
records are excluded from GEO.

## Verification

From `backend` with Docker running, use

```powershell
docker compose up -d --wait --wait-timeout 150
npm run test:infra
npm run test:presence
npm run smoke:infra
npm run smoke:presence
```

The presence smoke test uses the loopback Compose ports, the isolated
`mechmitra_phase2_test` database and a unique Redis prefix. It creates synthetic
accounts and one repair, exercises the existing repair API and actual socket
connections, and removes only its own fixtures. It simulates GPS callbacks
and a network interruption. It tests a shortened lease and lost Redis keys
without flushing Redis or resetting a database.

For manual testing, use a test account and browser location override on
localhost. With the switch off, verify there is no GPS watch. Go online and
allow precise location. Verify near-20-second updates under idle and frequent
GPS changes. Use these commands in `backend` to check membership and TTL
without printing coordinates. Replace the placeholder with your test user ID.

```powershell
docker compose exec redis redis-cli ZCARD 'mechmitra:{presence}:geo'
docker compose exec redis redis-cli TTL 'mechmitra:{presence}:mechanic:<id>'
docker compose exec redis redis-cli HGET 'mechmitra:{presence}:mechanic:<id>' availability
```

Go offline and verify immediate GEO removal. Deny permission, disconnect and
reconnect the browser, and check that a busy account remains outside GEO.
Run `npm run build` from `frontend` for the production bundle. Stop the isolated
services when finished with `docker compose stop` in `backend`.
