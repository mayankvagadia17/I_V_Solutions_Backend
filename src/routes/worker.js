const { Router } = require('express');
const auth = require('../middlewares/auth');
const requireRole = require('../middlewares/requireRole');
const requirePasswordChanged = require('../middlewares/requirePasswordChanged');
const idempotency = require('../middlewares/idempotency');
const { ROLES } = require('../utils/constants');

const router = Router();
router.use(auth, requireRole(ROLES.WORKER), requirePasswordChanged, idempotency());

// TODO: worker endpoints (Phases 4–7).

module.exports = router;
