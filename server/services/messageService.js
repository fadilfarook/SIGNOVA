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