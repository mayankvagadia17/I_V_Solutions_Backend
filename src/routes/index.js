const { Router } = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { health, ready } = require('../controllers/healthController');

const router = Router();

router.get('/health', health);
router.get('/ready', asyncHandler(ready));
router.use('/auth', require('./auth'));
router.use('/admin', require('./admin'));
router.use('/customer', require('./customer'));
router.use('/worker', require('./worker'));

module.exports = router;
