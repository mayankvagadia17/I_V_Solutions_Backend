const { Router } = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { health } = require('../controllers/healthController');

const router = Router();

router.get('/health', asyncHandler(health));
router.use('/auth', require('./auth'));
router.use('/admin', require('./admin'));
router.use('/customer', require('./customer'));
router.use('/worker', require('./worker'));

module.exports = router;
