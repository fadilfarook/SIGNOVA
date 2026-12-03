const Call = require('../models/Call');

// Saves a finished call to the database. Called from socket/calls.js.
// It never throws: a database problem must not break a live call.
async function saveCall({ callerId, calleeId, mediaType = 'video', status, startedAt, answeredAt, endedAt, endReason }) {
  try {
    if (Call.db.readyState !== 1) {
      throw new Error('MongoDB is not connected; the call was not saved.');
    }
    const durationSeconds =
      answeredAt && endedAt ? Math.max(0, Math.round((endedAt - answeredAt) / 1000)) : 0;

    return await Call.create({
      caller: callerId,
      callee: calleeId,
      mediaType: mediaType === 'audio' ? 'audio' : 'video',
      status,
      startedAt,
      answeredAt: answeredAt || null,
      endedAt,
      durationSeconds,
      endReason: endReason || '',
    });
  } catch (error) {
    console.error('Could not save call history:', error.message);
    return null;
  }
}

// Latest calls where the user was the caller or the callee.
async function getCallsForUser(userId, limit = 50) {
  if (Call.db.readyState !== 1) {
    throw new Error('MongoDB is not connected; call history is unavailable.');
  }

  const calls = await Call.find({ $or: [{ caller: userId }, { callee: userId }] })
    .sort({ startedAt: -1, _id: -1 })
    .limit(limit)
    .lean();

  return calls.map((call) => {
    const callerId = String(call.caller);
    const isOutgoing = callerId === String(userId);
    return {
      id: String(call._id),
      direction: isOutgoing ? 'outgoing' : 'incoming',
      mediaType: call.mediaType === 'audio' ? 'audio' : 'video',
      status: call.status,
      contact: isOutgoing ? String(call.callee) : callerId,
      startedAt: call.startedAt,
      durationSeconds: call.durationSeconds || 0,
    };
  });
}

module.exports = { saveCall, getCallsForUser };
