<<<<<<< HEAD
# SIGNOVA Real-Time Communication

A standalone, integration-friendly Socket.IO and WebRTC module with a React interface. The backend can also be mounted on the HTTP server used by your main Express application.

## Project layout

```text
backend/
  src/auth.js                  Verifies JWTs and reads the authenticated user identity.
  src/socketServer.js          Authenticated presence, private chat rooms, and call signaling.
  src/index.js                 Standalone Express server, health check, and development login.
  .env.example                 Backend environment-variable template.
  package.json                 Backend dependencies and start scripts.
  package-lock.json            Exact backend dependency versions.
frontend/
  src/lib/socket.js            Socket.IO client configuration and JWT authentication.
  src/lib/webrtc.js            WebRTC peer connection and camera/microphone helpers.
  src/hooks/useSocket.js       Socket lifecycle, presence, errors, and online users.
  src/hooks/useCall.js         Call state, signaling, media controls, and cleanup.
  src/components/VideoCall.jsx Local and remote video tiles with call status.
  src/components/IncomingCall.jsx Incoming-call accept/reject dialog.
  src/components/CallControls.jsx Reusable microphone, camera, and end-call controls.
  src/components/ChatPanel.jsx Private messaging and peer presence.
  src/components/TranslationPanel.jsx AI integration display and translation history.
  src/components/ForgotPassword.jsx Account recovery request form.
  src/components/ResetPassword.jsx One-time password reset form.
  src/App.jsx                  Development sign-in and communication workspace.
  src/main.jsx                 React application entry point.
  src/styles.css               Responsive SIGNOVA visual design.
  index.html                   Vite HTML entry point and page metadata.
  vite.config.js               Vite and React plugin configuration.
  .env.example                 Frontend service URL and optional ICE configuration.
  package.json                 React/Vite dependencies and scripts.
  package-lock.json            Exact frontend dependency versions.
.gitignore                     Excludes local secrets, installed packages, and build output.
README.md                      Setup, test, integration, and AI handoff instructions.
```

## Run locally

Use Node.js 18 or newer. Open two terminals from the project root.

1. Prepare backend configuration:

   ```powershell
   cd backend
   Copy-Item .env.example .env
   ```

   Replace `JWT_SECRET` in `backend/.env` with a private random secret of at least 32 characters. Configure `FRONTEND_URL` and the `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` values for your email provider. Keep `DEV_AUTH_ENABLED=true` for local testing only. Never commit `.env` or share its credentials.

2. Start the backend:

   ```powershell
   npm install
   npm run dev
   ```

   The API and Socket.IO service listen on `http://localhost:4000`.

3. In the second terminal, start the frontend:

   ```powershell
   cd frontend
   Copy-Item .env.example .env
   npm install
   npm run dev
   ```

   Open the Vite URL shown in the terminal (normally `http://localhost:5173`).

Password reset links are valid for 30 minutes and can only be used once. Forgot-password requests return the same response whether or not an account exists. The forgot-password endpoint is limited to 5 requests per IP per 15 minutes; reset attempts are limited to 10 per IP per 15 minutes.

## Test with two users

1. Start the backend and frontend as described above. For two devices, serve the frontend over HTTPS and configure a TURN server if the devices are on restrictive networks.
2. Open the app in two browser profiles or on two devices. Two tabs also work for basic testing; use headphones to avoid feedback.
3. Sign in as `alex` in the first browser and `sam` in the second.
4. In Alex's **Private chat**, enter `sam`; in Sam's, enter `alex`. Confirm both users appear online.
5. Start a call from either browser. Accept it in the other browser and allow microphone access (and camera access if prompted).
6. Confirm each user hears the other. If the browser blocks audio autoplay, press **Enable remote audio** in the call header. Use headphones and speak in turn to verify both directions.
7. Test **Mute/Unmute** in each browser and confirm the other user hears the change. End the call and confirm the microphone/camera indicators turn off.
8. If media access fails, check the address is `localhost` or HTTPS, allow microphone access in that site's browser permissions, and select a working microphone in the operating system. Open the browser console and look for `[WebRTC]` messages to diagnose capture, signaling, ICE, or playback failures.
9. Toggle **Sign translation**. Its empty state is intentional until Member 3 connects the recognizer.

Camera/microphone access requires `localhost` or HTTPS and browser permission. The default STUN server is sufficient for many local/dev setups; a TURN server is needed for reliable calls across restrictive networks. Set `VITE_ICE_SERVERS` to comma-separated ICE URLs in `frontend/.env` if needed.

## Connect to your teammates' backend

- Add `backend/src/socketServer.js` and `backend/src/auth.js` to the main backend (or copy these two files into its module folder). Install `socket.io` and `jsonwebtoken` there if they are not already dependencies.
- Import `createSocketServer` from `socketServer.js` and call `createSocketServer(existingHttpServer, { jwtSecret: process.env.JWT_SECRET, clientOrigins: ['http://localhost:5173'] })` exactly once after creating the main HTTP server. Do not start a second listener in the integrated backend.
- Use the **same JWT signing secret** as the main backend. The token must contain the authenticated user's ID in the JWT `sub` claim; the optional display name is the `name` claim. If your existing token uses a different claim, adapt `verifyToken` in `backend/src/auth.js` to your backend's verified payload shape—never trust an ID supplied in a socket event.
- In the frontend, provide the existing login token to `useSocket(token)`. The UI's `/api/dev-token` flow is strictly for local demos and should be disabled in production (`DEV_AUTH_ENABLED=false`, `NODE_ENV=production`).
- Set `VITE_API_URL` and `VITE_SOCKET_URL` in `frontend/.env` to the main backend origin if it is not `http://localhost:4000`. Add that frontend origin to the backend's CORS allowlist.

### Events

| Direction | Event | Payload |
|---|---|---|
| Client → server | `chat:join` | `{ peerId }` |
| Client → server | `chat:message` | `{ recipientId, text }` |
| Server → client | `chat:message` | `{ id, senderId, senderName, recipientId, text, sentAt }` |
| Server → client | `presence:snapshot` | `string[]` online user IDs |
| Server → clients | `presence:update` | `{ userId, isOnline }` |
| Client → server | `call:invite` | `{ calleeId }` |
| Server → client | `call:incoming` | `{ callId, callerId, callerName }` |
| Client ↔ server | `call:accept`, `call:reject`, `call:end` | `{ callId }` |
| Client ↔ server | `call:offer`, `call:answer` | `{ callId, offer/answer }` |
| Client ↔ server | `call:ice-candidate` | `{ callId, candidate }` |

Socket events with invalid input return an `app:error` event. Call signaling is restricted to the two sockets that are actually in the call; only one active call per user is allowed. A ringing call times out after 45 seconds. The caller must grant camera/microphone access before ringing; the recipient must grant access before accepting. If a camera is missing or busy, the call continues with the microphone only.

## How WebRTC signaling works

WebRTC carries the audio and video itself, peer to peer. Socket.IO only carries the small setup messages that let the two browsers find each other. Those messages are the signaling. The media never goes through this server.

1. **Invite.** The caller turns on the camera and microphone, then emits `call:invite` with the other person's user ID. The server checks that the callee is online and that neither person is already in a call. It creates a `callId`, remembers which socket started the call, and emits `call:incoming` to every device of the callee. The caller receives `call:ringing`. If nobody accepts within 45 seconds, the server emits `call:ended` with reason `timeout`.

2. **Accept.** The callee grants media access and emits `call:accept`. The server marks the call connected and remembers the accepting socket. Other devices of the callee receive `call:ended` with reason `answered_elsewhere`, so a phone and a laptop do not both join. Both participants then receive `call:accepted`.

3. **Offer.** The caller creates an `RTCPeerConnection`, adds the local microphone and camera tracks, and calls `createOffer()`. The offer is a Session Description Protocol (SDP) text that lists the codecs and media the caller can use. The caller stores it with `setLocalDescription` and emits `call:offer`. The server forwards that offer only to the callee's accepting socket.

4. **Answer.** The callee stores the offer with `setRemoteDescription`, calls `createAnswer()`, stores that answer as the local description, and emits `call:answer`. The server forwards it only to the caller's socket. The caller stores it with `setRemoteDescription`. Both peers now agree on the media format.

5. **ICE candidates.** While the descriptions are set, each browser gathers Interactive Connectivity Establishment (ICE) candidates: possible network addresses (local, STUN-reflexive, or TURN-relay). Each candidate is emitted as `call:ice-candidate` and forwarded to the other socket. If a candidate arrives before the remote description is ready, the client queues it and applies it immediately afterward with `addIceCandidate`. Once both sides have a working candidate pair, `connectionState` becomes `connected` and the remote `<video>` element plays `ontrack`'s stream.

6. **End and failure.** Either person emits `call:end`. The server tells both users `call:ended` and forgets the call. The client stops every media track and closes the peer connection. If the socket that owns the call disconnects, the server ends the call with reason `user_disconnected`. A `disconnected` peer connection is given 12 seconds to recover. If it becomes `failed`, the caller sends one fresh offer with ICE restart; if that still fails, the call is ended. Permission denials are reported before a call is allowed to ring or be accepted.

## AI integration contract

The translation panel is UI-only; it does not load or run an AI model. Once the MediaPipe/TensorFlow.js module has a result, it can send:

```js
window.dispatchEvent(new CustomEvent('signova:translation', {
  detail: {
    gesture: 'HELLO',
    text: 'Hello',
    confidence: 0.94,
    timestamp: new Date().toISOString(),
  },
}));
```

The panel displays the recognized gesture, translated text, confidence percentage, and recent history. Connect the camera stream from the active call to Member 3's recognizer separately; emit results only while sign translation is enabled.
=======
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
| MUHAMMED FADIL FAROOK | Backend: auth, contacts, chats, sockets, call history |
| SANAY N | WebRTC calling |
| MOHAMMED FADI MOIDEEN | ASL recognition |
| MOHAMMED SARBHAS | Frontend |
>>>>>>> 6eb5e2a94bc7460123e91b5613fc7092ede5fb08
