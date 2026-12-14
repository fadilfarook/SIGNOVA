const { Server } = require('socket.io');
const { verifyToken } = require('../auth');
const { registerCallHandlers, userRoom } = require('./calls');
const { registerSignTranslationHandlers } = require('./signTranslation');
const { getConversation, saveMessage } = require('../services/messageService');

const CHAT_ROOM_PREFIX = 'private-chat:';

function privateChatRoom(firstUserId, secondUserId) {
  return `${CHAT_ROOM_PREFIX}${[firstUserId, secondUserId].sort().join(':')}`;
}

function isValidChatPeer(peerId, userId) {
  return typeof peerId === 'string'
    && /^[a-zA-Z0-9_-]{1,64}$/.test(peerId)
    && peerId !== userId;
}

// Creates the Socket.IO server, authenticates every connection with the JWT,
// puts each user in a personal room, and registers the call handlers.
function initSocket(httpServer) {
  const clientOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim());

  const io = new Server(httpServer, {
    cors: { origin: clientOrigins, methods: ['GET', 'POST'] },
  });

  // --- Authentication -------------------------------------------------------
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      if (typeof token !== 'string') return next(new Error('Authentication required'));

      socket.data.user = verifyToken(token, process.env.JWT_SECRET);
      return next();
    } catch (error) {
      return next(new Error('Invalid or expired authentication token'));
    }
  });

  // --- Connection -----------------------------------------------------------
  io.on('connection', async (socket) => {
    const user = socket.data.user;

    // Presence: send the current online user list and announce "online" for the first open tab/device.
    const alreadyOnline = (await io.in(userRoom(user.id)).fetchSockets()).length > 0;
    socket.join(userRoom(user.id));
    const connectedSockets = await io.fetchSockets();
    socket.emit('presence:snapshot', [...new Set(connectedSockets.map((s) => s.data.user.id))]);
    if (!alreadyOnline) io.emit('presence:update', { userId: user.id, isOnline: true });

    socket.on('presence:get', async (_payload, ack) => {
      const sockets = await io.fetchSockets();
      const ids = [...new Set(sockets.map((s) => s.data.user.id))];
      if (typeof ack === 'function') ack(ids);
      else socket.emit('presence:snapshot', ids);
    });

    socket.on('chat:join', (payload = {}) => {
      const peerId = payload && payload.peerId;
      if (!isValidChatPeer(peerId, user.id)) {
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

    socket.on('chat:message', async (payload = {}) => {
      const message = payload || {};
      const recipientId = message.recipientId;
      const text = typeof message.text === 'string' ? message.text.trim() : '';
      if (!isValidChatPeer(recipientId, user.id) || !text || text.length > 4000) {
        socket.emit('app:error', { message: 'Message must have a valid recipient and contain 1–4000 characters.' });
        return;
      }

      if (!socket.rooms.has(privateChatRoom(user.id, recipientId))) {
        socket.emit('app:error', { message: 'Join the private chat before sending a message.' });
        return;
      }

      const savedMessage = await saveMessage({
        senderId: user.id,
        recipientId,
        text,
      });
      if (!savedMessage) {
        socket.emit('app:error', { message: 'The message could not be saved.' });
        return;
      }

      io.to(userRoom(user.id)).to(userRoom(recipientId)).emit('chat:message', {
        ...savedMessage,
        senderName: user.name,
      });
    });

    socket.on('chat:history', async (payload = {}, ack) => {
      if (typeof ack !== 'function') {
        socket.emit('app:error', { message: 'A callback is required to load chat history.' });
        return;
      }

      const historyRequest = payload || {};
      const peerId = historyRequest.peerId;
      if (!isValidChatPeer(peerId, user.id)) {
        ack({ error: 'Enter a valid user ID to load chat history.' });
        return;
      }

      let before;
      if (historyRequest.before !== undefined) {
        before = new Date(historyRequest.before);
        if (Number.isNaN(before.getTime())) {
          ack({ error: 'before must be a valid ISO date.' });
          return;
        }
      }

      try {
        const messages = await getConversation(user.id, peerId, { limit: 50, before });
        ack({ messages });
      } catch (error) {
        console.error('Could not load chat history:', error.message);
        ack({ error: 'Chat history could not be loaded.' });
      }
    });

    registerCallHandlers(io, socket);
    registerSignTranslationHandlers(io, socket);

    socket.on('disconnect', async () => {
      const stillOnline = (await io.in(userRoom(user.id)).fetchSockets()).length > 0;
      if (!stillOnline) io.emit('presence:update', { userId: user.id, isOnline: false });
    });
  });

  return io;
}

module.exports = { initSocket };