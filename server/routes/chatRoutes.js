const express = require('express');
const auth = require('../middleware/auth');
const c = require('../controllers/chatController');

const router = express.Router();
router.use(auth);

router.get('/', c.getChats);
router.post('/', c.createOrGetChat);
router.get('/:id/messages', c.getMessages);
router.post('/:id/messages', c.sendMessage);

module.exports = router;