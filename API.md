# Signova Backend API

## Run it

```
git pull origin main
cd server
npm install
copy .env.example .env   (then fill in MONGO_URI and JWT_SECRET)
npm run dev              (wait for "MongoDB connected" and "Server on 5000")
```

- REST base URL: `http://localhost:5000/api`
- Socket: `http://localhost:5000` (Socket.IO)
- CORS is open, so `http://localhost:5173` works.

## Auth header

Send `Authorization: Bearer <token>` on every route except register and login.

- Token lasts 7 days. There is no logout endpoint: delete the token on the client.
- Errors are always JSON: `{ "message": "..." }`
- Status codes: 400 bad input, 401 not logged in or bad token, 403 not allowed, 404 not found.
- Dates are ISO strings.

## Auth

**POST /auth/register** `{ username, email, password }`
Username min 3 characters, password min 6.
201 `{ token, user: { id, username, email } }`

**POST /auth/login** `{ email, password }`
200 `{ token, user: { id, username, email } }`, 401 `{ message }`

**GET /users/me**
200 `{ id, username, email, avatar }`

## Search

**GET /users/search?q=abc** (min 2 characters, max 10 results, excludes yourself)
200 `[ { _id, username, avatar, isOnline } ]`

## Contacts

- **POST /contacts/request** `{ userId }`: 201, or 400 `{ message }`
- **GET /contacts/requests** (incoming, pending): 200 `[ { _id, sender: { _id, username, avatar }, status, createdAt } ]`
- **PUT /contacts/requests/:id/accept**: 200 `{ message }`
- **DELETE /contacts/requests/:id** (decline): 200 `{ message }`
- **GET /contacts**: 200 `[ { _id, username, avatar, isOnline, lastSeen } ]`

There is no endpoint yet for requests you sent.

## Chats

**POST /chats** `{ userId }` opens or returns the chat with a contact.
200 `{ _id, participants: [...] }`, 403 if they are not your contact.

**GET /chats** (newest first)
200 `[ { _id, contact: { _id, username, avatar, isOnline, lastSeen }, lastMessage: { text, type, sender, createdAt, read } | undefined, unread } ]`

**GET /chats/:chatId/messages** (last 50, oldest first, marks incoming as read)
200 `[ { _id, chat, sender, text, type, read, createdAt } ]`
`type` is `text` or `call` (a call summary such as "Video call, 02:15").

**POST /chats/:chatId/messages** `{ text }`
201, saved only and not pushed live. In the app, send messages with the socket event `send_message`.

To talk to a person: `POST /chats { userId }` first, then use the returned `_id`.

## Call history

**GET /calls**
200 `[ { _id, direction: 'incoming'|'outgoing', contact: { _id, username, avatar }, type: 'audio'|'video', status: 'completed'|'missed'|'rejected'|'cancelled', startedAt, duration (seconds) } ]`

Calls are saved automatically when they end.

## Socket: connect

```js
const socket = io('http://localhost:5000', { auth: { token } })
```

Refused with "Unauthorized" if the token is bad. Connect after login.

## Socket: messages

Client to server:
- `send_message` `{ chatId, text }`, ack `{ ok, message }` or `{ error }`

Server to client:
- `new_message` `{ _id, chat, sender, text, type, read, createdAt }`. Sent to both people, including the sender's own tabs, so render messages from this event. Call summaries arrive here too (`type: 'call'`, plus `senderName`).
- `presence` `{ userId, isOnline, lastSeen? }`

## Socket: calls

Client to server:
- `call:invite` `{ calleeId, mediaType: 'audio'|'video' }`
- `call:accept` `{ callId }`
- `call:reject` `{ callId, reason? }`
- `call:end` `{ callId }`
- `call:offer` `{ callId, offer }`
- `call:answer` `{ callId, answer }`
- `call:ice-candidate` `{ callId, candidate }`

Server to client:
- `call:ringing` `{ callId, calleeId }` (to the caller)
- `call:incoming` `{ callId, callerId, callerName, mediaType }`
- `call:accepted` `{ callId }` (to both; the caller then sends the offer)
- `call:rejected` `{ callId, reason }`
- `call:ended` `{ callId, reason }`
- `call:unavailable` `{ calleeId, reason: 'offline'|'busy' }`
- `call:offer`, `call:answer`, `call:ice-candidate`: relayed to the other person
- `app:error` `{ message }`

Rules: only accepted contacts can call each other, the callee must be online, one call per user, and unanswered calls end as missed after 30 seconds.

## Things to watch

- Ids are `_id` in most responses, but `id` inside the login and register `user`.
- In `new_message`, `sender` is the sender's id. Compare it with `user.id` to decide if a bubble is yours.
- Signaling payloads (`offer`, `answer`, `candidate`) must be objects.