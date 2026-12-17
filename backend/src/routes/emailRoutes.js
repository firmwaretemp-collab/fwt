const express = require('express');
const emailController = require('../controllers/emailController');
// const emailActionController = require('../controllers/emailActionController');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

router.get('/messages', authenticate, authorize('ADMIN'), emailController.list);
router.get('/messages/:id', authenticate, authorize('ADMIN'), emailController.get);
router.get('/status', authenticate, authorize('ADMIN'), emailController.status);

router.post('/import', authenticate, authorize('ADMIN'), emailController.importEmails);
// router.post('/request-wo', emailActionController.requestWorkOrder);

module.exports = router;