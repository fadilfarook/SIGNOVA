const express = require('express');
const auth = require('../middleware/auth');
const { getMe, searchUsers } = require('../controllers/userController');

const router = express.Router();

router.get('/me', auth, getMe);
router.get('/search', auth, searchUsers);

module.exports = router;