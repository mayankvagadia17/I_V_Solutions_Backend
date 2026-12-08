const { Router } = require('express');
const auth = require('../middlewares/auth');
const requireRole = require('../middlewares/requireRole');
const requirePasswordChanged = require('../middlewares/requirePasswordChanged');
const idempotency = require('../middlewares/idempotency');
const validate = require('../middlewares/validate');
const { ROLES } = require('../utils/constants');
const v = require('../validators/admin');
const users = require('../controllers/admin/usersController');

const router = Router();
router.use(auth, requireRole(ROLES.ADMIN), requirePasswordChanged, idempotency());

router.post('/customers', validate(v.createUser), users.createCustomer);
router.post('/workers', validate(v.createUser), users.createWorker);
router.post('/users/:id/reset-password', validate(v.idParam, 'params'), validate(v.resetPassword), users.resetPassword);

// TODO: Phase 3 — customers, cards, accounts and workers CRUD.

module.exports = router;
