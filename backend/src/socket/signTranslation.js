const {
  callRoom,
  getActiveCallForUser,
  onCallEnded,
} = require('./calls');

const DEFAULT_CONFIDENCE_THRESHOLD = 0.75;
const DEFAULT_CONSECUTIVE_PREDICTIONS = 2;
const DEFAULT_DUPLICATE_COOLDOWN_MS = 2000;

function readPositiveNumber(envValue, fallback, { min = 0, max = Infinity } = {}) {
  const parsed = Number(envValue);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

function getSignConfig() {
  return {
    confidenceThreshold: readPositiveNumber(
      process.env.SIGN_CONFIDENCE_THRESHOLD,
      DEFAULT_CONFIDENCE_THRESHOLD,
      { min: 0.01, max: 1 }
    ),
    consecutivePredictions: Math.floor(readPositiveNumber(
      process.env.SIGN_CONSECUTIVE_PREDICTIONS,
      DEFAULT_CONSECUTIVE_PREDICTIONS,
      { min: 1, max: 20 }
    )),
    duplicateCooldownMs: readPositiveNumber(
      process.env.SIGN_DUPLICATE_COOLDOWN_MS,
      DEFAULT_DUPLICATE_COOLDOWN_MS,
      { min: 0, max: 60000 }
    ),
  };
}

// Active sign-language sessions indexed by callId -> Map<userId, sessionState>.
const signSessionsByCall = new Map();
let callCleanupRegistered = false;

function buildSignError(callId, code, message, extra = {}) {
  return {
    callId: typeof callId === 'string' ? callId : null,
    code,
    message,
    timestamp: new Date().toISOString(),
    ...extra,
  };
}

function emitSignError(socket, callId, code, message, extra = {}) {
  socket.emit('sign:error', buildSignError(callId, code, message, extra));
}

function clearUserSignSession(callId, userId) {
  const callSessions = signSessionsByCall.get(callId);
  if (!callSessions) return null;
  const existing = callSessions.get(userId) || null;
  callSessions.delete(userId);
  if (callSessions.size === 0) signSessionsByCall.delete(callId);
  return existing;
}

function clearSignSessionsForCall(io, callId, reason = 'call_ended') {
  const callSessions = signSessionsByCall.get(callId);
  if (!callSessions) return;

  const stoppedAt = new Date().toISOString();
  for (const [userId] of callSessions.entries()) {
    io.to(callRoom(callId)).emit('sign:stop', {
      callId,
      userId,
      reason,
      stoppedAt,
    });
  }
  signSessionsByCall.delete(callId);
}

function ensureCallCleanupHook() {
  if (callCleanupRegistered) return;
  callCleanupRegistered = true;
  onCallEnded((io, callId, reason) => {
    clearSignSessionsForCall(io, callId, reason || 'call_ended');
  });
}

function validateActiveCallParticipant(socket, userId, callId) {
  const call = getActiveCallForUser(userId, callId);
  if (!call || !socket.rooms.has(callRoom(callId))) {
    return null;
  }
  return call;
}

function registerSignTranslationHandlers(io, socket) {
  ensureCallCleanupHook();
  const user = socket.data.user;

  socket.on('sign:start', (payload = {}, ack) => {
    const callId = payload && payload.callId;
    const call = validateActiveCallParticipant(socket, user.id, callId);
    if (!call) {
      const error = buildSignError(
        callId,
        'CALL_NOT_ACTIVE',
        'Sign language translation is only available during an active call.'
      );
      socket.emit('sign:error', error);
      if (typeof ack === 'function') ack({ ok: false, error });
      return;
    }

    let callSessions = signSessionsByCall.get(callId);
    if (!callSessions) {
      callSessions = new Map();
      signSessionsByCall.set(callId, callSessions);
    }

    const startedAt = new Date().toISOString();
    callSessions.set(user.id, {
      socketId: socket.id,
      startedAt,
      streakGesture: null,
      streakCount: 0,
      lastEmittedGesture: null,
      lastEmittedAt: 0,
    });

    socket.to(callRoom(callId)).emit('sign:start', {
      callId,
      userId: user.id,
      userName: user.name,
      startedAt,
    });

    if (typeof ack === 'function') ack({ ok: true, callId, startedAt });
  });

  socket.on('sign:stop', (payload = {}, ack) => {
    const callId = payload && payload.callId;
    if (typeof callId !== 'string' || !callId) {
      if (typeof ack === 'function') ack({ ok: false });
      return;
    }

    const call = validateActiveCallParticipant(socket, user.id, callId);
    const removed = clearUserSignSession(callId, user.id);
    if (!call || !removed) {
      if (typeof ack === 'function') ack({ ok: true, callId });
      return;
    }

    const reason = typeof payload.reason === 'string' && payload.reason.trim()
      ? payload.reason.trim().slice(0, 64)
      : 'stopped';
    const stoppedAt = new Date().toISOString();

    socket.to(callRoom(callId)).emit('sign:stop', {
      callId,
      userId: user.id,
      reason,
      stoppedAt,
    });

    if (typeof ack === 'function') ack({ ok: true, callId, stoppedAt });
  });

  socket.on('sign:recognized', (payload = {}, ack) => {
    if (!payload || typeof payload !== 'object') {
      emitSignError(socket, null, 'INVALID_PAYLOAD', 'Invalid gesture recognition payload.');
      if (typeof ack === 'function') ack({ accepted: false, reason: 'invalid_payload' });
      return;
    }

    const { callId } = payload;
    const call = validateActiveCallParticipant(socket, user.id, callId);
    if (!call) {
      emitSignError(
        socket,
        callId,
        'CALL_NOT_ACTIVE',
        'Sign language translation is only available during an active call.'
      );
      if (typeof ack === 'function') ack({ accepted: false, reason: 'call_not_active' });
      return;
    }

    const callSessions = signSessionsByCall.get(callId);
    const session = callSessions && callSessions.get(user.id);
    if (!session || session.socketId !== socket.id) {
      emitSignError(
        socket,
        callId,
        'SIGN_NOT_STARTED',
        'Enable sign language translation before sending gestures.'
      );
      if (typeof ack === 'function') ack({ accepted: false, reason: 'sign_not_started' });
      return;
    }

    if (payload.supported === false) {
      session.streakGesture = null;
      session.streakCount = 0;
      const rawGesture = typeof payload.gesture === 'string' ? payload.gesture.trim().slice(0, 64) : '';
      const message = typeof payload.message === 'string' && payload.message.trim()
        ? payload.message.trim().slice(0, 200)
        : 'This sign is not supported yet.';
      emitSignError(socket, callId, 'UNSUPPORTED_SIGN', message, {
        supported: false,
        gesture: rawGesture || null,
      });
      if (typeof ack === 'function') ack({ accepted: false, reason: 'unsupported_sign' });
      return;
    }

    if (payload.supported !== undefined && typeof payload.supported !== 'boolean') {
      emitSignError(socket, callId, 'INVALID_PAYLOAD', 'The supported field must be a boolean.');
      if (typeof ack === 'function') ack({ accepted: false, reason: 'invalid_payload' });
      return;
    }

    const gesture = typeof payload.gesture === 'string' ? payload.gesture.trim() : '';
    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    const confidence = Number(payload.confidence);

    if (
      !gesture
      || gesture.length > 64
      || !text
      || text.length > 200
      || !Number.isFinite(confidence)
      || confidence < 0
      || confidence > 1
    ) {
      emitSignError(
        socket,
        callId,
        'INVALID_PAYLOAD',
        'Gesture payload requires valid gesture, text, and confidence between 0 and 1.'
      );
      if (typeof ack === 'function') ack({ accepted: false, reason: 'invalid_payload' });
      return;
    }

    const { confidenceThreshold, consecutivePredictions, duplicateCooldownMs } = getSignConfig();

    if (confidence < confidenceThreshold) {
      session.streakGesture = null;
      session.streakCount = 0;
      if (typeof ack === 'function') {
        ack({ accepted: false, reason: 'below_confidence_threshold', threshold: confidenceThreshold });
      }
      return;
    }

    const normalizedGesture = gesture.toUpperCase();
    if (session.streakGesture === normalizedGesture) {
      session.streakCount += 1;
    } else {
      session.streakGesture = normalizedGesture;
      session.streakCount = 1;
    }

    if (session.streakCount < consecutivePredictions) {
      if (typeof ack === 'function') {
        ack({
          accepted: false,
          reason: 'awaiting_consecutive_prediction',
          count: session.streakCount,
          required: consecutivePredictions,
        });
      }
      return;
    }

    const now = Date.now();
    if (
      session.lastEmittedGesture === normalizedGesture
      && (now - session.lastEmittedAt) < duplicateCooldownMs
    ) {
      if (typeof ack === 'function') {
        ack({ accepted: false, reason: 'duplicate_suppressed' });
      }
      return;
    }

    session.lastEmittedGesture = normalizedGesture;
    session.lastEmittedAt = now;

    const translation = {
      callId,
      senderId: user.id,
      senderName: user.name,
      supported: true,
      gesture: normalizedGesture,
      text,
      confidence: Number(confidence.toFixed(4)),
      timestamp: new Date().toISOString(),
    };

    socket.to(callRoom(callId)).emit('sign:translation', translation);
    if (typeof ack === 'function') ack({ accepted: true, translation });
  });

  socket.on('sign:error', (payload = {}, ack) => {
    const callId = payload && payload.callId;
    const call = validateActiveCallParticipant(socket, user.id, callId);
    if (!call) {
      if (typeof ack === 'function') ack({ ok: false });
      return;
    }

    const callSessions = signSessionsByCall.get(callId);
    const session = callSessions && callSessions.get(user.id);
    if (session) {
      session.streakGesture = null;
      session.streakCount = 0;
    }

    const code = typeof payload.code === 'string' && payload.code.trim()
      ? payload.code.trim().slice(0, 64)
      : 'RECOGNITION_ERROR';
    const message = typeof payload.message === 'string' && payload.message.trim()
      ? payload.message.trim().slice(0, 300)
      : 'Sign language recognition encountered an error.';

    socket.to(callRoom(callId)).emit('sign:error', buildSignError(callId, code, message, {
      senderId: user.id,
      senderName: user.name,
    }));

    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('disconnect', () => {
    const stoppedAt = new Date().toISOString();
    for (const [callId, callSessions] of signSessionsByCall.entries()) {
      const session = callSessions.get(user.id);
      if (session && session.socketId === socket.id) {
        callSessions.delete(user.id);
        if (callSessions.size === 0) signSessionsByCall.delete(callId);
        socket.to(callRoom(callId)).emit('sign:stop', {
          callId,
          userId: user.id,
          reason: 'user_disconnected',
          stoppedAt,
        });
      }
    }
  });
}

module.exports = {
  registerSignTranslationHandlers,
  clearSignSessionsForCall,
  getSignConfig,
};
