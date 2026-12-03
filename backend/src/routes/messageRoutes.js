const express = require('express');
const { getChats, getMessageHistory } = require('../controllers/messageController');
const { protect } = require('../middleware/auth');

const router = express.Router();

router.get('/:peerId', protect, getMessageHistory);

module.exports = router;