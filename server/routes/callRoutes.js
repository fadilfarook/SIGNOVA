const express = require('express');
const auth = require('../middleware/auth');
const { getCalls } = require('../controllers/callController');

const router = express.Router();
router.get('/', auth, getCalls);

module.exports = router;