const mongoose = require('mongoose');
const Message = require('../models/Message');
const User = require('../models/User');

function toMessageDto(message) {
  const createdAt = message.createdAt instanceof Date
    ? message.createdAt
    : new Date(message.createdAt);
  const id = String(message._id);

  return {
    _id: id,
    id,
    senderId: String(message.sender),
    recipientId: String(message.recipient),
    text: message.text,
    type: message.type || 'text',
    createdAt,
    sentAt: createdAt.toISOString(),
  };
}

async function saveMessage(input = {}) {
  try {
    const { senderId, recipientId, text, type = 'text' } = input || {};
    if (!mongoose.isValidObjectId(senderId) || !mongoose.isValidObjectId(recipientId)) {
      throw new Error('Message sender and recipient must be valid User IDs.');
    }
    if (typeof text !== 'string' || !text.trim() || text.trim().length > 4000) {
      throw new Error('Message text must contain 1–4000 characters.');
    }
    if (!['text', 'call'].includes(type)) {
      throw new Error('Message type must be text or call.');
    }
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB is not connected; the message was not saved.');
    }

    const message = await Message.create({
      sender: senderId,
      recipient: recipientId,
      text: text.trim(),
      type,
    });
    return toMessageDto(message);
  } catch (error) {
    console.error('Could not save chat message:', error.message);
    return null;
  }
}

async function getConversation(userId, peerId, { limit = 50, before } = {}) {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('MongoDB is not connected; chat history is unavailable.');
  }

  const filter = {
    $or: [
      { sender: userId, recipient: peerId },
      { sender: peerId, recipient: userId },
    ],
  };
  if (before) filter.createdAt = { $lt: before };

  const messages = await Message.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .lean();
  return messages.reverse().map(toMessageDto);
}

async function getRecentChats(userId) {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('MongoDB is not connected; recent chats are unavailable.');
  }

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const chats = await Message.aggregate([
    { $match: { $or: [{ sender: userObjectId }, { recipient: userObjectId }] } },
    {
      $set: {
        contact: {
          $cond: [{ $eq: ['$sender', userObjectId] }, '$recipient', '$sender'],
        },
      },
    },
    { $sort: { createdAt: -1, _id: -1 } },
    { $group: { _id: '$contact', lastMessage: { $first: '$$ROOT' } } },
    { $sort: { 'lastMessage.createdAt': -1 } },
    {
      $project: {
        _id: 0,
        contact: { $toString: '$_id' },
        lastMessageAt: '$lastMessage.createdAt',
        lastMessage: {
          _id: { $toString: '$lastMessage._id' },
          id: { $toString: '$lastMessage._id' },
          senderId: { $toString: '$lastMessage.sender' },
          recipientId: { $toString: '$lastMessage.recipient' },
          text: '$lastMessage.text',
          type: '$lastMessage.type',
          createdAt: '$lastMessage.createdAt',
        },
      },
    },
  ]);
  const contactIds = chats.map((chat) => new mongoose.Types.ObjectId(chat.contact));
  const contacts = await User.find({ _id: { $in: contactIds } })
    .select('_id name username')
    .lean();
  const contactsById = new Map(contacts.map((contact) => [String(contact._id), contact]));

  return chats.map((chat) => {
    const contact = contactsById.get(chat.contact);
    return {
      contact: {
        id: chat.contact,
        name: contact ? contact.name : chat.contact,
        username: contact ? contact.username : '',
      },
      lastMessage: chat.lastMessage,
      lastMessageAt: chat.lastMessageAt,
    };
  });
}

module.exports = { saveMessage, getConversation, getRecentChats };