const mongoose = require('mongoose');

const callSchema = new mongoose.Schema(
    {
        caller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        callee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        mediaType: { type: String, enum: ['audio', 'video'], default: 'video' },
        status: { type: String, enum: ['completed', 'missed', 'rejected', 'cancelled'], required: true },
        startedAt: { type: Date, default: Date.now },
        answeredAt: Date,
        endedAt: Date,
        endReason: String,
    },
    { timestamps: true }
);

module.exports = mongoose.model('Call', callSchema);