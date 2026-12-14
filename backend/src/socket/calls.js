const crypto = require('crypto');
const { saveCall } = require('../services/callService');
const { saveMessage } = require('../services/messageService');

// How long the callee's phone rings before the call counts as missed.
const RING_TIMEOUT_MS = 30 * 1000;

// Shared call state (one entry per active call).
//   callId -> { callerId, calleeId, status: 'ringing' | 'connected', startedAt, answeredAt, ringTimer }
const calls = new Map();
// userId -> callId  (a user can be in only one call at a time)
const callByUser = new Map();
const callEndedListeners = new Set();

const CALL_ROOM_PREFIX = 'call:';
const userRoom = (userId) => `user:${userId}`;
const callRoom = (callId) => `${CALL_ROOM_PREFIX}${callId}`;
const isValidId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);

function onCallEnded(listener) {
  if (typeof listener === 'function') callEndedListeners.add(listener);
  return () => callEndedListeners.delete(listener);
}

// Returns the active connected call only if the user is a current participant.
function getActiveCallForUser(userId, callId) {
  if (typeof callId !== 'string' || !callId || !isValidId(userId)) return null;
  if (callByUser.get(userId) !== callId) return null;
  const call = calls.get(callId);
  if (!call || call.status !== 'connected') return null;
  if (call.callerId !== userId && call.calleeId !== userId) return null;
  return call;
}

function getPeerUserId(call, userId) {
  if (!call) return null;
  return call.callerId === userId ? call.calleeId : call.callerId;
}

function formatDuration(durationSeconds) {
  const minutes = Math.floor(durationSeconds / 60).toString().padStart(2, '0');
  const seconds = (durationSeconds % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}

async function saveCallMessage(io, call, status, durationSeconds) {
  const callType = call.mediaType === 'audio' ? 'voice' : 'video';
  const label = callType === 'voice' ? 'Voice call' : 'Video call';
  const text = status === 'completed'
    ? `${label}, ${formatDuration(durationSeconds)}`
    : status === 'rejected'
      ? `${label} declined`
      : status === 'cancelled'
        ? `${label} cancelled`
        : `Missed ${callType} call`;
  const message = await saveMessage({
    senderId: call.callerId,
    recipientId: call.calleeId,
    text,
    type: 'call',
  });
  if (!message) return;

  io.to(userRoom(call.callerId)).to(userRoom(call.calleeId)).emit('chat:message', {
    ...message,
    senderName: call.callerName || call.callerId,
  });
}

// Ends a call, tells both users, and saves it to call history.
async function finishCall(io, callId, { event, reason, status }) {
  const call = calls.get(callId);
  if (!call) return;

  clearTimeout(call.ringTimer);
  calls.delete(callId);
  callByUser.delete(call.callerId);
  callByUser.delete(call.calleeId);

  for (const listener of callEndedListeners) {
    try {
      listener(io, callId, reason);
    } catch (error) {
      console.error('Error in call-ended listener:', error.message);
    }
  }
  io.in(callRoom(callId)).socketsLeave(callRoom(callId));

  const endedAt = new Date();
  const durationSeconds = call.answeredAt
    ? Math.max(0, Math.round((endedAt - call.answeredAt) / 1000))
    : 0;
  await Promise.all([
    saveCall({
      callerId: call.callerId,
      calleeId: call.calleeId,
      mediaType: call.mediaType,
      status,
      startedAt: call.startedAt,
      answeredAt: call.answeredAt,
      endedAt,
      endReason: reason,
    }),
    saveCallMessage(io, call, status, durationSeconds),
  ]);
  io.to(userRoom(call.callerId)).to(userRoom(call.calleeId)).emit(event, { callId, reason });
}

function registerCallHandlers(io, socket) {
  const user = socket.data.user;

  // Returns the call only if this user is one of its two participants.
  function getMyCall(payload) {
    const callId = payload && payload.callId;
    const call = typeof callId === 'string' ? calls.get(callId) : null;
    if (!call || (call.callerId !== user.id && call.calleeId !== user.id)) {
      socket.emit('app:error', { message: 'This call is no longer available.' });
      return null;
    }
    return call;
  }

  // 1. Caller starts a call ---------------------------------------------------
  socket.on('call:invite', async (payload = {}) => {
    const calleeId = payload.calleeId;
    const mediaType = payload.mediaType === 'audio' ? 'audio' : 'video';
    if (!isValidId(calleeId) || calleeId === user.id) {
      socket.emit('app:error', { message: 'Choose a valid user to call.' });
      return;
    }

    const calleeOnline = (await io.in(userRoom(calleeId)).fetchSockets()).length > 0;
    if (!calleeOnline || callByUser.has(user.id) || callByUser.has(calleeId)) {
      const reason = !calleeOnline ? 'offline' : 'busy';
      socket.emit('call:unavailable', { calleeId, reason });
      const startedAt = new Date();
      await Promise.all([
        saveCall({
          callerId: user.id,
          calleeId,
          mediaType,
          status: 'missed',
          startedAt,
          endedAt: new Date(),
          endReason: reason,
        }),
        saveCallMessage(io, {
          callerId: user.id,
          calleeId,
          callerName: user.name,
          mediaType,
        }, 'missed', 0),
      ]);
      return;
    }

    const callId = crypto.randomUUID();
    const call = {
      callerId: user.id,
      calleeId,
      callerName: user.name,
      mediaType,
      status: 'ringing',
      startedAt: new Date(),
      answeredAt: null,
      ringTimer: null,
    };
    call.ringTimer = setTimeout(() => {
      finishCall(io, callId, { event: 'call:ended', reason: 'no_answer', status: 'missed' });
    }, RING_TIMEOUT_MS);

    calls.set(callId, call);
    callByUser.set(user.id, callId);
    callByUser.set(calleeId, callId);
    socket.join(callRoom(callId));

    io.to(userRoom(calleeId)).emit('call:incoming', {
      callId,
      callerId: user.id,
      callerName: user.name,
      mediaType,
    });
    socket.emit('call:ringing', { callId, calleeId });
  });

  // 2. Callee accepts ---------------------------------------------------------
  socket.on('call:accept', (payload = {}) => {
    const call = getMyCall(payload);
    if (!call || call.calleeId !== user.id || call.status !== 'ringing') return;

    clearTimeout(call.ringTimer);
    call.status = 'connected';
    call.answeredAt = new Date();
    socket.join(callRoom(payload.callId));
    // Caller starts WebRTC (sends the offer) only after receiving this.
    io.to(userRoom(call.callerId)).to(userRoom(call.calleeId)).emit('call:accepted', {
      callId: payload.callId,
    });
  });

  // 3. Callee rejects ---------------------------------------------------------
  socket.on('call:reject', (payload = {}) => {
    const call = getMyCall(payload);
    if (!call || call.calleeId !== user.id || call.status !== 'ringing') return;

    const reason = payload.reason === 'media_unavailable' ? 'media_unavailable' : 'rejected';
    finishCall(io, payload.callId, { event: 'call:rejected', reason, status: 'rejected' });
  });

  // 4. Relay WebRTC signaling (offer / answer / ice-candidate) ----------------
  for (const event of ['call:offer', 'call:answer', 'call:ice-candidate']) {
    socket.on(event, (payload = {}) => {
      const call = getMyCall(payload);
      if (!call || call.status !== 'connected') return;

      const key = event === 'call:ice-candidate' ? 'candidate' : event.slice('call:'.length);
      const data = payload[key];
      if (!data || typeof data !== 'object') {
        socket.emit('app:error', { message: `Invalid ${key} signaling data.` });
        return;
      }

      const peerId = call.callerId === user.id ? call.calleeId : call.callerId;
      const relayedPayload = { callId: payload.callId, [key]: data };
      if (event === 'call:offer') relayedPayload.mediaType = call.mediaType;
      io.to(userRoom(peerId)).emit(event, relayedPayload);
    });
  }

  // 5. Either user ends the call ---------------------------------------------
  socket.on('call:end', (payload = {}) => {
    const call = getMyCall(payload);
    if (!call) return;

    // Caller hangs up while still ringing = cancelled. Otherwise completed.
    const status = call.status === 'connected' ? 'completed' : 'cancelled';
    finishCall(io, payload.callId, { event: 'call:ended', reason: 'ended', status });
  });

  // 6. Cleanup if the user closes the tab / loses connection ------------------
  socket.on('disconnect', async () => {
    const callId = callByUser.get(user.id);
    if (!callId) return;

    // Only end the call if the user has no other tab/device still connected.
    const stillOnline = (await io.in(userRoom(user.id)).fetchSockets()).length > 0;
    if (stillOnline) return;

    const call = calls.get(callId);
    if (!call) return;
    const status = call.status === 'connected' ? 'completed' : 'missed';
    finishCall(io, callId, { event: 'call:ended', reason: 'user_disconnected', status });
  });
}

module.exports = {
  registerCallHandlers,
  userRoom,
  callRoom,
  getActiveCallForUser,
  getPeerUserId,
  onCallEnded,
};
