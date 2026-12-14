const Call = require('../models/Call');

exports.getCalls = async (req, res) => {
    const me = req.user._id;
    const calls = await Call.find({ $or: [{ caller: me }, { callee: me }] })
        .populate('caller callee', 'username avatar')
        .sort({ startedAt: -1 })
        .limit(50);

    res.json(
        calls.map((c) => {
            const outgoing = c.caller._id.equals(me);
            return {
                _id: c._id,
                direction: outgoing ? 'outgoing' : 'incoming',
                contact: outgoing ? c.callee : c.caller,
                type: c.mediaType,
                status: c.status,
                startedAt: c.startedAt,
                duration: c.answeredAt && c.endedAt ? Math.round((c.endedAt - c.answeredAt) / 1000) : 0,
            };
        })
    );
};