# MechMitra backend

Express API using MongoDB and Mongoose. Requires Node.js 20 or newer and a
MongoDB instance.

See [Phase 1 infrastructure](PHASE1.md) for optional Kafka, Redis, authenticated
Socket.IO, transaction readiness, local Docker Compose and verification commands.

See [Phase 2 availability](PHASE2.md) for the mechanic switch, GPS heartbeats,
Redis keys, socket events and tests. This can run on an existing standalone
MongoDB server with only the Redis container.

See [Phase 3 repair requests](PHASE3.md) for the transactional request API,
the independent Kafka publisher, test commands and standalone compatibility.

See [Phase 4 matching](PHASE4.md) for the Redis radius search, persistent
offers, Kafka consumer group, batch publication and isolated integration test.

See [Phase 5 notifications](PHASE5.md) for Redis-backed Socket.IO delivery,
the notification worker, authenticated dashboard recovery and test commands.

See [Phase 6 assignment](PHASE6.md) for the authenticated Accept endpoint,
reservation and release rules, and concurrent HTTP integration tests.

See [Phase 7 synchronization and expiration](PHASE7.md) for the request
deadline, expiry worker, authenticated socket events and recovery tests.

See [Phase 8 reliability and load tests](PHASE8.md) for measured latency,
capacity, outage recovery, monitoring and deployment requirements.

## Setup

1. Copy `.env.example` to `.env`.
2. Set `MONGODB_URI` in `.env` to your local MongoDB URL or MongoDB Atlas
   connection string. Set `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET`, and
   `PASSWORD_RESET_SECRET` to different random values of at least 32 characters. Generate each with
   `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`.
   Set the `SMTP_*` variables and `MAIL_FROM` to your mail provider's SMTP
   settings. Keep `.env` private.
3. Install dependencies and start the API:

```powershell
npm install
npm run dev
```

The server connects to MongoDB before it starts listening. The health endpoint
is `GET http://localhost:3000/api/health`.

## Authentication

- `POST /api/auth/register` accepts `{ "name", "email", "password" }`, stores
  signup details in a temporary pending-registration record, and sends a
  six-digit email verification code. It creates no user or authenticated
  session until the email is verified.
- `POST /api/auth/verify-email` accepts `{ "email", "code" }` and activates the
  account after the code is verified.
- `POST /api/auth/resend-verification` accepts `{ "email" }` and sends another
  code for an unverified account, with a 60-second request cooldown.
- `POST /api/auth/login` accepts `{ "email", "password", "rememberMe" }` and
  returns an access token. When `rememberMe` is true, the refresh cookie persists
  for the configured refresh-token lifetime; otherwise it is a browser-session
  cookie. The choice is preserved when the refresh token rotates.
- `POST /api/auth/refresh` rotates the HttpOnly refresh cookie and returns a
  new access token. Send browser requests with credentials enabled.
- `POST /api/auth/logout` revokes the current refresh session and clears its
  cookie.
- `GET /api/auth/me` is protected by `Authorization: Bearer <access-token>`.
- `PATCH /api/auth/profile` updates the signed-in user's mobile number.
- `POST /api/auth/change-password` changes the password after verifying the
  current password and revokes refresh sessions.
- `DELETE /api/auth/account` deletes the signed-in account after current
  password and explicit confirmation.
- `POST /api/auth/forgot-password` requests a six-digit email code.
- `POST /api/auth/verify-reset-code` verifies the code and returns a short-lived
  password-reset token.
- `POST /api/auth/reset-password` updates the password using that token.

Refresh tokens are stored as hashes in MongoDB and rotated on use. The default
access-token lifetime is 15 minutes and refresh-token lifetime is 7 days. Set
`CLIENT_ORIGIN` to the frontend origin if it differs from the local Vite URL.
Browser calls to `/api/auth/refresh` and `/api/auth/logout` must use
`credentials: 'include'` so the HttpOnly refresh cookie is sent. Keep the API
and frontend on the same site so the `SameSite=Strict` cookie can be used.
Password-reset email delivery requires valid SMTP settings. Codes expire after
5 minutes and allow up to five attempts. After verification, the password-reset
token is valid for 5 minutes. Account verification codes also expire after
5 minutes and allow up to five attempts. Existing accounts remain verified by
default when the `emailVerified` field is absent. Pending signup records are
automatically removed after 24 hours if they are not verified.

### Mechanic authentication

Use `POST /api/auth/mechanic/signup` (also available at
`/api/auth/mechanic/register`) with a JSON body like this.

```json
{
  "name": "Example Mechanic",
  "email": "mechanic@example.com",
  "password": "<your password>",
  "mobileNumber": "+91 90000 00000",
  "mechanicProfile": {
    "workshopName": "Example Garage",
    "serviceArea": "Pune",
    "vehicleTypes": ["Bike", "Car"]
  }
}
```

The workshop name is optional. Choose Bike, Car or both. A successful request
returns HTTP 202 with `requiresEmailVerification: true`. Only a temporary
`PendingRegistration` is saved at this stage. The password and code are hashed.

- `POST /api/auth/mechanic/verify-email` accepts `{ "email", "code" }` and
  creates the verified user and mechanic profile from the pending details.
- `POST /api/auth/mechanic/resend-verification` accepts `{ "email" }`.
  The same five-minute expiry, five attempts and 60-second cooldown apply.
- `POST /api/auth/mechanic/login` accepts `{ "email", "password", "rememberMe" }`.
  It requires a verified account with a mechanic profile and uses the same
  session, refresh and logout endpoints as customer login.

An existing customer can add a mechanic profile without registering a second
account. Send a bearer token on all three requests. Start with
`POST /api/auth/mechanic-profile` using `mobileNumber` and `mechanicProfile`.
The server emails the signed-in account. Use
`POST /api/auth/mechanic-profile/resend-verification` to resend the code.
Submit `{ "code" }` to `POST /api/auth/mechanic-profile/verify-email` to
activate the profile. An active customer repair must be finished first.

## MVC structure

- `src/models` contains Mongoose models.
- `src/controllers` contains request handlers and application logic.
- `src/routes` maps API paths to controllers. JSON responses are the API views.
- `src/config/database.js` owns the MongoDB connection.

The starter `ServiceRequest` resource supports:

- `GET /api/service-requests`
- `POST /api/service-requests`
- `GET /api/service-requests/:id`
- `PATCH /api/service-requests/:id`
- `DELETE /api/service-requests/:id`

Set `PORT` to change the server port. Use `npm start` to run without Node's
watch mode.
