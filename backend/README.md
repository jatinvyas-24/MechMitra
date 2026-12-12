# MechMitra backend

Express API using MongoDB and Mongoose. Requires Node.js 20 or newer and a
MongoDB instance.

## Setup

1. Copy `.env.example` to `.env`.
2. Set `MONGODB_URI` in `.env` to your local MongoDB URL or MongoDB Atlas
   connection string. Set `ACCESS_TOKEN_SECRET` and `REFRESH_TOKEN_SECRET` to
   different random values of at least 32 characters. Generate each with
   `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`.
   Keep `.env` private.
3. Install dependencies and start the API:

```powershell
npm install
npm run dev
```

The server connects to MongoDB before it starts listening. The health endpoint
is `GET http://localhost:3000/api/health`.

## Authentication

- `POST /api/auth/register` accepts `{ "name", "email", "password" }`, stores
  a bcrypt password hash, and returns a short-lived access token.
- `POST /api/auth/login` accepts `{ "email", "password" }` and returns an
  access token.
- `POST /api/auth/refresh` rotates the HttpOnly refresh cookie and returns a
  new access token. Send browser requests with credentials enabled.
- `POST /api/auth/logout` revokes the current refresh session and clears its
  cookie.
- `GET /api/auth/me` is protected by `Authorization: Bearer <access-token>`.

Refresh tokens are stored as hashes in MongoDB and rotated on use. The default
access-token lifetime is 15 minutes and refresh-token lifetime is 7 days. Set
`CLIENT_ORIGIN` to the frontend origin if it differs from the local Vite URL.
Browser calls to `/api/auth/refresh` and `/api/auth/logout` must use
`credentials: 'include'` so the HttpOnly refresh cookie is sent. Keep the API
and frontend on the same site so the `SameSite=Strict` cookie can be used.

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
