const Chat = require('../models/Chat');
const Message = require('../models/Message');

exports.saveMessage = async (chatId, senderId, text) => {
  const chat = await Chat.findOne({ _id: chatId, participants: senderId });
  if (!chat) return null;

  const message = await Message.create({ chat: chat._id, sender: senderId, text });
  chat.lastMessage = message._id;
  await chat.save();
  return message;
};

exports.createCallMessage = async (callerId, calleeId, text) => {
  let chat = await Chat.findOne({ participants: { $all: [callerId, calleeId], $size: 2 } });
  if (!chat) chat = await Chat.create({ participants: [callerId, calleeId] });

  const message = await Message.create({ chat: chat._id, sender: callerId, text, type: 'call' });
  chat.lastMessage = message._id;
  await chat.save();
  return message.toObject({ flattenObjectIds: true });
};