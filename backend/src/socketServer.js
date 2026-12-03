const { Server } = require('socket.io');
const { verifyToken } = require('./auth');

const USER_ROOM_PREFIX = 'user:';
const CHAT_ROOM_PREFIX = 'private-chat:';

function userRoom(userId) {
  return `${USER_ROOM_PREFIX}${userId}`;
}

function privateChatRoom(firstUserId, secondUserId) {
  return `${CHAT_ROOM_PREFIX}${[firstUserId, secondUserId].sort().join(':')}`;
}

function isValidUserId(userId) {
  return typeof userId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(userId);
}

const RING_TIMEOUT_MS = 45000;

function createSocketServer(httpServer, { jwtSecret, clientOrigins }) {
  const io = new Server(httpServer, {
    cors: {
      origin: clientOrigins,
      methods: ['GET', 'POST'],
    },
  });
  const onlineUsers = new Map();
  const calls = new Map();
  const activeCallsByUser = new Map();

  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      if (typeof token !== 'string') {
        return next(new Error('Authentication required'));
      }

      const user = verifyToken(token, jwtSecret);
      if (!isValidUserId(user.id)) {
        return next(new Error('Invalid authentication token'));
      }
      socket.data.user = user;
      return next();
    } catch (error) {
      return next(new Error('Invalid or expired authentication token'));
    }
  });

  function emitPresence(userId, isOnline) {
    io.emit('presence:update', { userId, isOnline });
  }

  function finishCall(callId, event, reason) {
    const call = calls.get(callId);
    if (!call) return;

    clearTimeout(call.ringTimer);
    calls.delete(callId);
    if (activeCallsByUser.get(call.callerId) === callId) activeCallsByUser.delete(call.callerId);
    if (activeCallsByUser.get(call.calleeId) === callId) activeCallsByUser.delete(call.calleeId);
    const payload = { callId, reason };
    io.to(userRoom(call.callerId)).emit(event, payload);
    io.to(userRoom(call.calleeId)).emit(event, payload);
  }

  function getCallForParticipant(socket, payload, { quiet = false } = {}) {
    const callId = payload && payload.callId;
    const call = typeof callId === 'string' ? calls.get(callId) : null;
    const userId = socket.data.user.id;
    if (!call || (call.callerId !== userId && call.calleeId !== userId)) {
      if (!quiet) socket.emit('app:error', { message: 'This call is no longer available.' });
      return null;
    }
    return call;
  }

  function peerSocketId(call, senderId) {
    return senderId === call.callerId ? call.calleeSocketId : call.callerSocketId;
  }

  function relayToPeer(call, senderId, event, payload) {
    const targetSocketId = peerSocketId(call, senderId);
    const target = targetSocketId && io.sockets.sockets.get(targetSocketId);
    if (!target) {
      console.log('relay miss', { event, targetSocketId, known: Array.from(io.sockets.sockets.keys()), callee: call.calleeSocketId, caller: call.callerSocketId, senderId, status: call.status });
      finishCall(payload.callId, 'call:ended', 'user_disconnected');
      return;
    }
    target.emit(event, payload);
  }

  io.on('connection', (socket) => {
    const user = socket.data.user;
    const userSockets = onlineUsers.get(user.id) || new Set();
    const wasOffline = userSockets.size === 0;
    userSockets.add(socket.id);
    onlineUsers.set(user.id, userSockets);
    socket.join(userRoom(user.id));

    socket.emit('presence:snapshot', Array.from(onlineUsers.keys()));
    if (wasOffline) emitPresence(user.id, true);

    socket.onAny((eventName) => {
      if (String(eventName).startsWith('call:')) console.log('recv', user.id, socket.id, eventName);
    });

    socket.on('chat:join', (payload = {}) => {
      const peerId = payload.peerId;
      if (!isValidUserId(peerId) || peerId === user.id) {
        socket.emit('app:error', { message: 'Enter a valid user ID to open a private chat.' });
        return;
      }

      const room = privateChatRoom(user.id, peerId);
      for (const joinedRoom of Array.from(socket.rooms)) {
        if (joinedRoom.startsWith(CHAT_ROOM_PREFIX) && joinedRoom !== room) socket.leave(joinedRoom);
      }
      socket.join(room);
      socket.emit('chat:joined', { peerId, room });
    });

    socket.on('chat:message', (payload = {}) => {
      const recipientId = payload.recipientId;
      const text = typeof payload.text === 'string' ? payload.text.trim() : '';
      if (!isValidUserId(recipientId) || recipientId === user.id || !text || text.length > 4000) {
        socket.emit('app:error', { message: 'Message must have a valid recipient and contain 1–4000 characters.' });
        return;
      }

      const room = privateChatRoom(user.id, recipientId);
      if (!socket.rooms.has(room)) {
        socket.emit('app:error', { message: 'Join the private chat before sending a message.' });
        return;
      }

      const message = {
        id: `${Date.now()}-${socket.id}`,
        senderId: user.id,
        senderName: user.name,
        recipientId,
        text,
        sentAt: new Date().toISOString(),
      };
      const roomSockets = io.sockets.adapter.rooms.get(room);
      const recipientInRoom = roomSockets && Array.from(roomSockets).some((socketId) => {
        const member = io.sockets.sockets.get(socketId);
        return member && member.data.user.id === recipientId;
      });

      if (recipientInRoom) {
        io.to(room).emit('chat:message', message);
      } else {
        io.to(userRoom(recipientId)).emit('chat:message', message);
        io.to(userRoom(user.id)).emit('chat:message', message);
      }
    });

    socket.on('call:invite', (payload = {}) => {
      const calleeId = payload.calleeId;
      if (!isValidUserId(calleeId) || calleeId === user.id) {
        socket.emit('app:error', { message: 'Choose a valid user to call.' });
        return;
      }
      if (!onlineUsers.has(calleeId)) {
        socket.emit('call:unavailable', { calleeId, reason: 'offline' });
        return;
      }
      if (activeCallsByUser.has(user.id) || activeCallsByUser.has(calleeId)) {
        socket.emit('call:unavailable', { calleeId, reason: 'busy' });
        return;
      }

      const callId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const call = {
        callerId: user.id,
        calleeId,
        callerSocketId: socket.id,
        calleeSocketId: null,
        status: 'ringing',
        ringTimer: setTimeout(() => {
          const current = calls.get(callId);
          if (current && current.status === 'ringing') finishCall(callId, 'call:ended', 'timeout');
        }, RING_TIMEOUT_MS),
      };
      calls.set(callId, call);
      activeCallsByUser.set(user.id, callId);
      activeCallsByUser.set(calleeId, callId);

      io.to(userRoom(calleeId)).emit('call:incoming', {
        callId,
        callerId: user.id,
        callerName: user.name,
      });
      socket.emit('call:ringing', { callId, calleeId });
    });

    socket.on('call:accept', (payload = {}) => {
      const call = getCallForParticipant(socket, payload);
      if (!call || call.calleeId !== user.id || call.status !== 'ringing') return;

      if (!io.sockets.sockets.get(call.callerSocketId)) {
        finishCall(payload.callId, 'call:ended', 'user_disconnected');
        return;
      }

      call.status = 'connected';
      call.calleeSocketId = socket.id;
      io.to(userRoom(call.calleeId)).except(socket.id).emit('call:ended', {
        callId: payload.callId,
        reason: 'answered_elsewhere',
      });
      io.to(call.callerSocketId).emit('call:accepted', { callId: payload.callId });
      socket.emit('call:accepted', { callId: payload.callId });
    });

    socket.on('call:reject', (payload = {}) => {
      const call = getCallForParticipant(socket, payload);
      if (!call || call.calleeId !== user.id || call.status !== 'ringing') return;
      const reason = payload.reason === 'media_unavailable' ? 'media_unavailable' : 'rejected';
      finishCall(payload.callId, 'call:rejected', reason);
    });

    for (const event of ['call:offer', 'call:answer', 'call:ice-candidate']) {
      socket.on(event, (payload = {}) => {
        console.log('handler', event, payload && Object.keys(payload));
        const call = getCallForParticipant(socket, payload);
        if (!call || call.status !== 'connected') {
          console.log('signal drop', event, { hasCall: Boolean(call), status: call && call.status, payload });
          return;
        }

        const contentKey = event === 'call:ice-candidate' ? 'candidate' : event.slice('call:'.length);
        const content = payload[contentKey];
        const validOffer = event === 'call:offer' && content && content.type === 'offer' && typeof content.sdp === 'string';
        const validAnswer = event === 'call:answer' && content && content.type === 'answer' && typeof content.sdp === 'string';
        const validCandidate = event === 'call:ice-candidate' && content && typeof content.candidate === 'string';
        if (!validOffer && !validAnswer && !validCandidate) {
          socket.emit('app:error', { message: `Invalid ${event.slice('call:'.length)} signaling data.` });
          return;
        }
        if ((event === 'call:offer' && user.id !== call.callerId) || (event === 'call:answer' && user.id !== call.calleeId)) {
          socket.emit('app:error', { message: 'This signaling message is not allowed for your role in the call.' });
          return;
        }

        relayToPeer(call, user.id, event, { callId: payload.callId, [contentKey]: content });
      });
    }

    socket.on('call:end', (payload = {}) => {
      const call = getCallForParticipant(socket, payload, { quiet: true });
      if (!call) return;
      finishCall(payload.callId, 'call:ended', 'ended');
    });

    socket.on('disconnect', () => {
      const currentSockets = onlineUsers.get(user.id);
      if (currentSockets) {
        currentSockets.delete(socket.id);
        if (currentSockets.size === 0) {
          onlineUsers.delete(user.id);
          emitPresence(user.id, false);
        }
      }

      const callId = activeCallsByUser.get(user.id);
      const call = callId && calls.get(callId);
      const ownsCallSocket = call && (call.callerSocketId === socket.id || call.calleeSocketId === socket.id);
      const userGoneWhileRinging = call && call.status === 'ringing' && !onlineUsers.has(user.id);
      if (ownsCallSocket || userGoneWhileRinging) {
        finishCall(callId, 'call:ended', 'user_disconnected');
      }
    });
  });

  return io;
}

module.exports = { createSocketServer };
