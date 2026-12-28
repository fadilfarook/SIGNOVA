# SIGNOVA API

The backend runs on the configured `PORT` (4000 by default). Protected REST
routes require `Authorization: Bearer <token>`. JWTs expire after seven days.

## Authentication and users

### `POST /api/auth/register`

Request:

```json
{
  "email": "person@example.com",
  "name": "Full Name",
  "username": "person_1",
  "password": "at-least-8-characters"
}
```

Returns `{ "token": "...", "user": { "id": "...", "name": "...", "username": "...", "email": "..." } }`.
Email and username must be unique. Duplicate values return `Email already
registered` or `Username already taken`. Registration and login are limited to
10 requests per IP per 15 minutes.

### `POST /api/auth/login`

Request: `{ "identifier": "email-or-username", "password": "..." }`.
Success returns the same token/user shape as registration. Invalid credentials
return the generic `Invalid credentials` error.

### `POST /api/auth/forgot-password`

Request: `{ "email": "person@example.com" }`.
Returns HTTP 202 with the same generic message whether the email is registered
or not. If it is registered, SIGNOVA sends a password reset link. Returns
HTTP 503 when the reset URL or SMTP configuration is missing or invalid.
Configure
`FRONTEND_URL` and the `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`,
`SMTP_PASS`, and `SMTP_FROM` environment variables on the backend. Requests are
limited to 5 per IP per 15 minutes.

### `POST /api/auth/reset-password`

Request: `{ "token": "<reset-token>", "password": "<new-password>" }`.
Reset tokens expire after 30 minutes and are single-use; only their SHA-256
hashes are stored. Passwords must be at least 8 characters and contain a
lowercase letter, uppercase letter, number, and symbol, with a maximum of 72
UTF-8 bytes for bcrypt. Requests are limited to 10 per IP per 15 minutes.
Success returns `{ "message": "Your password has been reset. You can now log in." }`.

### `GET /api/auth/me`

Returns the authenticated user: `{ "user": { "id": "...", "name": "...", "username": "...", "email": "..." } }`.

### `GET /api/users/search?q=<prefix>`

Searches usernames and names by case-insensitive prefix, returning at most 10
users and excluding the authenticated user:

```json
{ "users": [{ "id": "user-id", "name": "Full Name", "username": "person_1" }] }
```

Search results do not include email addresses or password hashes.

## Messages and chats

The existing `Message` model is used; no duplicate model is created. Its
fields are `sender`, `recipient` (ObjectId references to `User`), `text`
(trimmed, maximum 4000 characters), and `type` (`text` or `call`, default
`text`), with Mongoose `createdAt`/`updatedAt` timestamps and an index on
`{ sender, recipient, createdAt }`.

The authenticated user ID is always taken from the JWT, never from request
data.

### `GET /api/messages/:peerId?limit=50&before=<ISO date>`

Returns a page of conversation messages, oldest-to-newest:

```json
{
  "messages": [{
    "_id": "message-id",
    "senderId": "user-id",
    "recipientId": "peer-id",
    "text": "Hello",
    "type": "text",
    "createdAt": "2026-12-02T00:00:00.000Z",
    "sentAt": "2026-12-02T00:00:00.000Z"
  }]
}
```

`limit` defaults to 50 and is capped at 100. `before` is an exclusive date
cursor. Message history does not expose email addresses or password hashes.

### `GET /api/chats`

Returns recent conversations, newest first, with each contact's public name
and username:

```json
{
  "chats": [{
    "contact": { "id": "user-id", "name": "Full Name", "username": "person_1" },
    "lastMessage": { "id": "message-id", "text": "Hello", "type": "text" },
    "lastMessageAt": "2026-12-02T00:00:00.000Z"
  }]
}
```

Recent chats do not expose email addresses or password hashes.

## Call history

### `GET /api/calls?limit=50`

Returns the latest calls in which the authenticated user was the caller or
callee:

```json
{
  "calls": [{
    "id": "call-id",
    "direction": "outgoing",
    "status": "completed",
    "contact": "user-id",
    "startedAt": "2026-12-02T00:00:00.000Z",
    "durationSeconds": 45
  }]
}
```

Statuses are `completed`, `missed`, `rejected`, or `cancelled`. When MongoDB is
available, call attempts are recorded for offline/busy users, timeouts,
rejections, cancellations, and ended calls. A `type: "call"` message is also
added to the conversation.

## Socket.IO

Connect with the JWT in the Socket.IO handshake: `auth: { token }`. The server
authenticates the socket and joins it to the user's private room.

### Messaging events

- `chat:join` with `{ "peerId": "user-id" }` joins a private conversation.
- `chat:message` from the client uses `{ "recipientId": "user-id", "text": "..." }`.
  The server validates and saves the message before broadcasting its saved
  record (including `_id` and `createdAt`) to both users.
- `chat:history` accepts `{ "peerId": "user-id", "before": "ISO date" }` and an
  acknowledgement callback; it returns `{ "messages": [...] }` or `{ "error": "..." }`.
- `app:error` reports validation, persistence, and socket errors.

### Call events

Existing call event names are retained: `call:invite`, `call:incoming`,
`call:ringing`, `call:accept`, `call:accepted`, `call:reject`, `call:rejected`,
`call:offer`, `call:answer`, `call:ice-candidate`, `call:end`, `call:ended`,
and `call:unavailable`.

`call:invite` accepts `{ "calleeId": "user-id", "mediaType": "video" }`;
`mediaType` may be `video` or `audio` and defaults to `video`. Incoming call
notifications include the caller's ID/name and `mediaType`. WebRTC offer,
answer, and ICE candidate events are relayed only between the two call
participants.

## Health and development

- `GET /api/health` returns `{ "status": "ok" }`.
- `POST /api/dev-token` is available only outside production when
  `DEV_AUTH_ENABLED=true`; it is intended for local development, not real
  account login.
