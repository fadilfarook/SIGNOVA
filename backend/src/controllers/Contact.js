const mongoose = require('mongoose');
const ContactRequest = require('../models/ContactRequest');
const User = require('../models/User');

exports.sendRequest = async (req, res) => {
    const { userId } = req.body || {};
    const me = req.user._id;

    if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({ message: 'Invalid user id' });
    }
    if (me.equals(userId)) {
        return res.status(400).json({ message: 'You cannot add yourself' });
    }
    if (!(await User.exists({ _id: userId }))) {
        return res.status(404).json({ message: 'User not found' });
    }

    const existing = await ContactRequest.findOne({
        $or: [
            { sender: me, receiver: userId },
            { sender: userId, receiver: me },
        ],
    });
    if (existing) {
        const message = existing.status === 'accepted' ? 'Already in your contacts' : 'Request already exists';
        return res.status(400).json({ message });
    }

    const request = await ContactRequest.create({ sender: me, receiver: userId });
    res.status(201).json(request);
};

exports.getIncomingRequests = async (req, res) => {
    const requests = await ContactRequest.find({ receiver: req.user._id, status: 'pending' })
        .populate('sender', 'username avatar')
        .sort({ createdAt: -1 });
    res.json(requests);
};

exports.acceptRequest = async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(400).json({ message: 'Invalid request id' });
    }
    const request = await ContactRequest.findOne({
        _id: req.params.id,
        receiver: req.user._id,
        status: 'pending',
    });
    if (!request) return res.status(404).json({ message: 'Request not found' });

    request.status = 'accepted';
    await request.save();
    res.json({ message: 'Request accepted' });
};

exports.rejectRequest = async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(400).json({ message: 'Invalid request id' });
    }
    const result = await ContactRequest.deleteOne({
        _id: req.params.id,
        receiver: req.user._id,
        status: 'pending',
    });
    if (result.deletedCount === 0) return res.status(404).json({ message: 'Request not found' });
    res.json({ message: 'Request rejected' });
};

exports.getContacts = async (req, res) => {
    const me = req.user._id;
    const accepted = await ContactRequest.find({
        status: 'accepted',
        $or: [{ sender: me }, { receiver: me }],
    }).populate('sender receiver', 'username avatar isOnline lastSeen');

    const contacts = accepted.map((r) => (r.sender._id.equals(me) ? r.receiver : r.sender));
    res.json(contacts);
};