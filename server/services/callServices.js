const Call = require('../models/Call');

exports.saveCall = ({ callerId, calleeId, ...rest }) =>
    Call.create({ caller: callerId, callee: calleeId, ...rest });