exports.getMe = (req, res) => {
  const { _id, username, email, avatar } = req.user;
  res.json({ id: _id, username, email, avatar });
};

const User = require('../models/User');

exports.searchUsers = async (req, res) => {
  const q = (req.query.q || '').trim();
  if (q.length < 2) return res.json([]);

  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const users = await User.find({
    username: new RegExp(escaped, 'i'),
    _id: { $ne: req.user._id },
  })
    .select('username avatar isOnline')
    .limit(10);

  res.json(users);
};