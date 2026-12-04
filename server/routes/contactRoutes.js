const express = require('express');
const auth = require('../middleware/auth');
const c = require('../controllers/contactController');

const router = express.Router();
router.use(auth);

router.get('/', c.getContacts);
router.post('/request', c.sendRequest);
router.get('/requests', c.getIncomingRequests);
router.put('/requests/:id/accept', c.acceptRequest);
router.delete('/requests/:id', c.rejectRequest);

module.exports = router;