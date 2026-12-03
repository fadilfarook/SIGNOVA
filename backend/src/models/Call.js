const mongoose = require('mongoose');

// One document per call attempt. Powers the "Calls" screen (call history).
const callSchema = new mongoose.Schema(
  {
    caller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    callee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    mediaType: { type: String, enum: ['video', 'audio'], default: 'video' },
    // completed = answered and ended, missed = nobody answered / offline / busy,
    // rejected = callee declined, cancelled = caller hung up while ringing
    status: {
      type: String,
      enum: ['completed', 'missed', 'rejected', 'cancelled'],
      required: true,
    },
    startedAt: { type: Date, required: true },
    answeredAt: { type: Date, default: null },
    endedAt: { type: Date, required: true },
    durationSeconds: { type: Number, default: 0, min: 0 },
    endReason: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Call', callSchema);
