const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Chat = require('../models/Chat');
const { saveMessage } = require('../services/messageService');
const { registerCallHandlers, userRoom } = require('./calls');

const openSockets = new Map(); // userId -> number of open connections

module.exports = (httpServer) => {
  const io = new Server(httpServer, { cors: { origin: '*' } });

  // Reject the connection unless it carries a valid login token.
  io.use(async (socket, next) => {
    try {
      const decoded = jwt.verify(socket.handshake.auth.token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.id).select('username');
      if (!user) return next(new Error('Unauthorized'));
      socket.user = user;
      next();
    } catch (err) {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = socket.user._id.toString();

    // calls.js reads socket.data.user and uses the user:<id> room
    socket.data.user = { id: userId, name: socket.user.username };
    socket.join(userRoom(userId));
    registerCallHandlers(io, socket);

    // Track open connection count and register handlers before awaiting DB
    const count = (openSockets.get(userId) || 0) + 1;
    openSockets.set(userId, count);

    socket.on('send_message', async ({ chatId, text } = {}, ack) => {
      try {
        const clean = (text || '').trim();
        if (!clean || clean.length > 2000) return ack?.({ error: 'Invalid message' });

        const message = await saveMessage(chatId, userId, clean);
        if (!message) return ack?.({ error: 'Chat not found' });

        const chat = await Chat.findById(chatId);
        chat.participants.forEach((p) =>
          io.to(userRoom(p.toString())).emit('new_message', message)
        );
        ack?.({ ok: true, message });
      } catch (err) {
        ack?.({ error: 'Could not send message' });
      }
    });

    socket.on('disconnect', async () => {
      const left = (openSockets.get(userId) || 1) - 1;
      if (left > 0) return openSockets.set(userId, left);

      openSockets.delete(userId);
      const lastSeen = new Date();
      try {
        await User.findByIdAndUpdate(userId, { isOnline: false, lastSeen });
        socket.broadcast.emit('presence', { userId, isOnline: false, lastSeen });
      } catch (err) {
        console.error('Could not update offline status:', err.message);
      }
    });

    if (count === 1) {
      try {
        await User.findByIdAndUpdate(userId, { isOnline: true });
        socket.broadcast.emit('presence', { userId, isOnline: true });
      } catch (err) {
        console.error('Could not update online status:', err.message);
      }
    }
  });

  return io;
};