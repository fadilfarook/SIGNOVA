const User = require('../models/User');

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function searchUsers(req, res, next) {
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!query) return res.json({ users: [] });

  try {
    const prefix = new RegExp(`^${escapeRegex(query)}`, 'i');
    const users = await User.find({
      _id: { $ne: req.user.id },
      $or: [{ username: prefix }, { name: prefix }],
    })
      .select('_id name username')
      .sort({ username: 1 })
      .limit(10)
      .lean();

    return res.json({
      users: users.map((user) => ({
        id: String(user._id),
        name: user.name,
        username: user.username,
      })),
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = { searchUsers };