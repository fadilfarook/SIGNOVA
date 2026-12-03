const express = require('express');
const { getChats } = require('../controllers/messageController');
const { protect } = require('../middleware/auth');

const router = express.Router();

router.get('/', protect, getChats);

module.exports = router;