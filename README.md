# SIGNOVA
AI based bidirectional sign language communication system

# Signova

An AI-assisted sign language communication app. It is a WhatsApp-style messenger with live chat and video calls, and it can recognize a small set of American Sign Language (ASL) gestures during a call.

> **Scope:** Signova recognizes only **[N] predefined static ASL gestures**. It is not a full ASL translator.

## Features

- Register and login with JWT authentication
- Search users, send and accept contact requests
- One-to-one chat with live delivery, unread counts and online status
- Video and audio calls with WebRTC (Socket.IO for signaling)
- Call history, and call summaries shown inside the chat
- ASL gesture recognition during video calls: [describe what is built]
- Speech-to-text captions and text-to-speech: [describe what is built]

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React, JavaScript, React Router |
| Backend | Node.js, Express 5, Socket.IO |
| Database | MongoDB Atlas with Mongoose |
| Auth | JWT, bcryptjs |
| Calls | WebRTC (public STUN server) |
| AI | MediaPipe Hands, TensorFlow.js |

## Project structure

```
SIGNOVA/
  client/            React app
  server/
    server.js        entry point (Express + Socket.IO)
    config/          database connection
    models/          User, ContactRequest, Chat, Message, Call
    routes/          URL to controller mapping
    controllers/     request logic
    middleware/      auth (JWT check), errorHandler
    services/        messageService, callService
    socket/          index.js (auth, messaging, presence), calls.js (call signaling)
    scripts/         socketTest.js, callTest.js (manual test scripts)
  API.md             every REST route and socket event
```

## Setup

You need Node.js (LTS) and a MongoDB Atlas cluster.

```bash
git clone https://github.com/fadilfarook/SIGNOVA.git
cd SIGNOVA
```

### Backend

```bash
cd server
npm install
copy .env.example .env      # on Mac/Linux: cp .env.example .env
```

Fill in `server/.env`:

```
PORT=5000
MONGO_URI=<your Atlas connection string, with the database name signova>
JWT_SECRET=<any long random text>
```

Then start it:

```bash
npm run dev
```

You should see `MongoDB connected` and `Server on 5000`.

In Atlas, the database user needs read and write access, and the IP access list must allow your address (or `0.0.0.0/0` for development).

### Frontend

```bash
cd client
npm install
npm run dev      # [confirm the command and port with Member 4]
```

[Add anything else the client needs, for example the server URL setting.]

## How it works

**Authentication.** Login returns a JWT (payload `{ id }`, valid 7 days). REST routes read it from `Authorization: Bearer <token>` in `middleware/auth.js`. Sockets send it as `auth: { token }` when connecting, and `socket/index.js` verifies it the same way. Passwords are hashed with bcrypt and are never returned by the API.

**Messaging.** A chat can only exist between accepted contacts. Messages are saved through one function (`messageService.saveMessage`), which also checks that the sender belongs to the chat. When a message is sent over the socket, the server saves it and pushes `new_message` to both users' personal rooms.

**Online status.** Each user joins a room on connect. A user is marked offline only when their last open connection closes, so several tabs work correctly. All users are reset to offline when the server starts.

**Calls.** The server only relays signaling: ringing, accept, reject, and the WebRTC offer, answer and ICE candidates. Video and audio go directly between the two browsers. Only accepted contacts can call, a user can be in one call at a time, and an unanswered call becomes a missed call after 30 seconds. Every finished call is saved to history, and a summary line (for example "Video call, 02:15") is added to the chat.

**ASL recognition.** [Member 3: describe the pipeline: webcam frame, MediaPipe hand landmarks, normalization, classifier, confidence threshold, text and speech output.]

```
Backend request flow:
  request -> route -> (auth middleware) -> controller -> model -> response
  any error -> errorHandler -> { "message": "..." }
```

## API

See [API.md](API.md) for every REST route and socket event, with request and response shapes.

## Testing

The backend was tested by hand with Thunder Client (REST) and two Node scripts for the sockets. With the server running and two registered users who are contacts:

```bash
cd server
node scripts/socketTest.js <tokenA> <tokenB> <chatId>
node scripts/callTest.js <tokenA> <tokenB> <userBId>
```

Cases covered: duplicate registration, wrong password, missing or invalid token, duplicate contact requests, chatting with a non-contact (403), reading a chat you are not in (404), live message delivery, bad socket token (refused), a full call lifecycle, and calling a non-contact (refused).

ASL model results: [dataset size, number of people recorded, test accuracy, confusion matrix screenshot, what it fails on].

## Known limitations

- Recognizes only [N] static ASL gestures, tested under [describe conditions]. Accuracy drops with poor lighting and fast movement.
- Calls use a public STUN server only. Calls between some networks may fail without a TURN server.
- Active call state is kept in server memory, so a server restart ends current calls. This is fine for one server, but it would not scale to several.
- Access tokens last 7 days and there is no refresh token or logout endpoint.
- CORS is open to all origins, and there is no rate limiting. This is acceptable for development only.
- Updates and Communities are [simple placeholder pages / describe what exists].
- Not implemented: voice messages, file attachments, push notifications.

## Team

| Member | Area |
|---|---|
| [MUHAMMED FADIL FAROOK] | Backend: auth, contacts, chats, sockets, call history |
| [SANAY N] | WebRTC calling |
| [MOHAMMED FADI MOIDEEN] | ASL recognition |
| [MOHAMMED SARBHAS] | Frontend |