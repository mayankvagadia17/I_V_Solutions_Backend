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
const home = require('../controllers/customer/homeController');
const alerts = require('../controllers/alertsController');
const cards = require('../controllers/customer/cardsController');

const router = Router();
router.use(auth, requireRole(ROLES.CUSTOMER), requirePasswordChanged, idempotency());

const id = validate(v.idParam, 'params');
const keyed = idempotency({ required: true });

router.get('/home', home.home);
router.get('/profile', home.profile);
router.get('/alerts', validate(v.alerts, 'query'), alerts.list);
router.post('/alerts/read-all', validate(v.noBody), alerts.readAll);
router.post('/alerts/:id/read', id, validate(v.noBody), alerts.read);

router.post('/cards', keyed, validate(v.addCard), cards.add);
router.post('/cards/:id/deactivate', keyed, id, validate(v.noBody), cards.deactivate);

router.get('/bills', validate(v.listBills, 'query'), bills.list);
router.get('/bills/:id', id, bills.get);
router.post('/bills', keyed, validate(v.addBill), bills.add);
router.post('/bills/:id/approve', keyed, id, validate(v.noBody), bills.approve);
router.post('/bills/:id/decline', keyed, id, validate(v.declineBill), bills.decline);

router.get('/bills/:id/pay', id, pay.screen);
// idempotency() again: the router-level one cannot see the file until uploadImage has parsed it.
router.post('/bills/:id/payments', id, ...uploadImage('screenshot'), validate(v.submitPayment), keyed, pay.submit);
router.get('/accounts/:id/qr', id, pay.accountQr);
router.get('/wallet', validate(v.wallet, 'query'), pay.wallet);

module.exports = router;
