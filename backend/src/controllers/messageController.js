const mongoose = require('mongoose');
const { getConversation, getRecentChats } = require('../services/messageService');

function parseLimit(value) {
  if (value === undefined) return 50;
  const limit = Number(value);
  return Number.isInteger(limit) && limit >= 1 ? Math.min(limit, 100) : null;
}

async function getMessageHistory(req, res, next) {
  const { peerId } = req.params;
  const limit = parseLimit(req.query.limit);
  const before = req.query.before === undefined ? undefined : new Date(req.query.before);

  if (!mongoose.isValidObjectId(req.user.id) || !mongoose.isValidObjectId(peerId)) {
    return res.status(400).json({ error: 'User and peer IDs must be valid User IDs.' });
  }
  if (limit === null) {
    return res.status(400).json({ error: 'limit must be an integer from 1 to 100.' });
  }
  if (before && Number.isNaN(before.getTime())) {
    return res.status(400).json({ error: 'before must be a valid ISO date.' });
  }

  try {
    const messages = await getConversation(req.user.id, peerId, { limit, before });
    return res.json({ messages });
  } catch (error) {
    return next(error);
  }
}

async function getChats(req, res, next) {
  if (!mongoose.isValidObjectId(req.user.id)) {
    return res.status(400).json({ error: 'Authenticated user ID must be a valid User ID.' });
  }

  try {
    const chats = await getRecentChats(req.user.id);
    return res.json({ chats });
  } catch (error) {
    return next(error);
  }
}

module.exports = { getMessageHistory, getChats };