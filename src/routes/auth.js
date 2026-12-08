const { Router } = require('express');
const auth = require('../middlewares/auth');
const idempotency = require('../middlewares/idempotency');
const validate = require('../middlewares/validate');
const v = require('../validators/auth');
const ctrl = require('../controllers/auth/authController');

const router = Router();

// Public. Rate limited in app.js. No idempotency key: there is no user yet to scope it to.
router.post('/sign-in', validate(v.signIn), ctrl.signIn);

// Any signed-in role, including users who still have a temporary password.
router.use(auth, idempotency());
router.get('/me', ctrl.me);
router.post('/change-password', validate(v.changePassword), ctrl.changePassword);
router.post('/push-token', validate(v.pushToken), ctrl.registerPushToken);

module.exports = router;
