const mongoose = require('mongoose');
const { getCallsForUser } = require('../services/callService');

async function getCallHistory(req, res, next) {
  const requestedLimit = req.query.limit === undefined ? 50 : Number(req.query.limit);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1) {
    return res.status(400).json({ error: 'limit must be a positive integer.' });
  }
  if (!mongoose.isValidObjectId(req.user.id)) {
    return res.status(400).json({ error: 'Authenticated user ID must be a valid User ID.' });
  }

  try {
    const calls = await getCallsForUser(req.user.id, Math.min(requestedLimit, 100));
    return res.json({ calls });
  } catch (error) {
    return next(error);
  }
}

module.exports = { getCallHistory };
