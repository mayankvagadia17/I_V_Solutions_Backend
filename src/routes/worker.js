const { Router } = require('express');
const auth = require('../middlewares/auth');
const requireRole = require('../middlewares/requireRole');
const requirePasswordChanged = require('../middlewares/requirePasswordChanged');
const idempotency = require('../middlewares/idempotency');
const validate = require('../middlewares/validate');
const { uploadImage } = require('../middlewares/upload');
const { ROLES } = require('../utils/constants');
const v = require('../validators/worker');
const tasks = require('../controllers/worker/tasksController');

const router = Router();
router.use(auth, requireRole(ROLES.WORKER), requirePasswordChanged, idempotency());

const id = validate(v.idParam, 'params');

router.get('/tasks', validate(v.listTasks, 'query'), tasks.list);
router.get('/tasks/:id', id, tasks.get);
// idempotency() again: the router-level one cannot see the file until uploadImage has parsed it.
router.post('/tasks/:id/proof', id, ...uploadImage('screenshot'), validate(v.submitProof), idempotency({ required: true }), tasks.submitProof);
router.get('/history', validate(v.history, 'query'), tasks.history);

// TODO: worker alerts and profile (Phase 7).

module.exports = router;
