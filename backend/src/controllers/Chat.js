const mongoose = require('mongoose');
const Chat = require('../models/Chat');
const Message = require('../models/Message');
const ContactRequest = require('../models/ContactRequest');
const { saveMessage } = require('../services/messageService');

const PEOPLE = 'username avatar isOnline lastSeen';

exports.createOrGetChat = async (req, res) => {
    const { userId } = req.body || {};
    const me = req.user._id;

    if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({ message: 'Invalid user id' });
    }

    const isContact = await ContactRequest.exists({
        status: 'accepted',
        $or: [
            { sender: me, receiver: userId },
            { sender: userId, receiver: me },
        ],
    });
    if (!isContact) {
        return res.status(403).json({ message: 'You can only chat with your contacts' });
    }

    let chat = await Chat.findOne({ participants: { $all: [me, userId], $size: 2 } });
    if (!chat) chat = await Chat.create({ participants: [me, userId] });

    await chat.populate('participants', PEOPLE);
    res.status(200).json(chat);
};

exports.getChats = async (req, res) => {
    const me = req.user._id;
    const chats = await Chat.find({ participants: me })
        .populate('participants', PEOPLE)
        .populate('lastMessage')
        .sort({ updatedAt: -1 });

    const result = await Promise.all(
        chats.map(async (chat) => {
            const unread = await Message.countDocuments({
                chat: chat._id,
                sender: { $ne: me },
                read: false,
            });
            const contact = chat.participants.find((p) => !p._id.equals(me));
            return { _id: chat._id, contact, lastMessage: chat.lastMessage, unread };
        })
    );
    res.json(result);
};

exports.getMessages = async (req, res) => {
    const me = req.user._id;
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({ message: 'Invalid chat id' });
    }
    const chat = await Chat.findOne({ _id: id, participants: me });
    if (!chat) return res.status(404).json({ message: 'Chat not found' });

    const messages = await Message.find({ chat: id }).sort({ createdAt: -1 }).limit(50);
    await Message.updateMany({ chat: id, sender: { $ne: me }, read: false }, { read: true });

    res.json(messages.reverse());
};

exports.sendMessage = async (req, res) => {
    const { id } = req.params;
    const text = (req.body?.text || '').trim();

    if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({ message: 'Invalid chat id' });
    }
    if (!text) return res.status(400).json({ message: 'Message cannot be empty' });
    if (text.length > 2000) return res.status(400).json({ message: 'Message too long' });

    const message = await saveMessage(id, req.user._id, text);
    if (!message) return res.status(404).json({ message: 'Chat not found' });

    res.status(201).json(message);
};