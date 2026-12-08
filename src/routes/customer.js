const { Router } = require('express');
const auth = require('../middlewares/auth');
const requireRole = require('../middlewares/requireRole');
const requirePasswordChanged = require('../middlewares/requirePasswordChanged');
const idempotency = require('../middlewares/idempotency');
const validate = require('../middlewares/validate');
const { uploadImage } = require('../middlewares/upload');
const { ROLES } = require('../utils/constants');
const v = require('../validators/customer');
const bills = require('../controllers/customer/billsController');
const pay = require('../controllers/customer/paymentsController');

const router = Router();
router.use(auth, requireRole(ROLES.CUSTOMER), requirePasswordChanged, idempotency());

const id = validate(v.idParam, 'params');
const keyed = idempotency({ required: true });

router.post('/bills', keyed, validate(v.addBill), bills.add);
router.post('/bills/:id/approve', keyed, id, validate(v.noBody), bills.approve);
router.post('/bills/:id/decline', keyed, id, validate(v.declineBill), bills.decline);

router.get('/bills/:id/pay', id, pay.screen);
// idempotency() again: the router-level one cannot see the file until uploadImage has parsed it.
router.post('/bills/:id/payments', id, ...uploadImage('screenshot'), validate(v.submitPayment), keyed, pay.submit);
router.get('/accounts/:id/qr', id, pay.accountQr);
router.get('/wallet', validate(v.wallet, 'query'), pay.wallet);

// TODO: home, bill lists and detail, alerts, profile (Phase 7).

module.exports = router;
