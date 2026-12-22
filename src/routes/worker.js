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
const profile = require('../controllers/worker/profileController');
const bills = require('../controllers/worker/billsController');
const payments = require('../controllers/worker/paymentsController');
const alerts = require('../controllers/alertsController');

const router = Router();
router.use(auth, requireRole(ROLES.WORKER), requirePasswordChanged, idempotency());

const id = validate(v.idParam, 'params');

router.get('/tasks', validate(v.listTasks, 'query'), tasks.list);
router.get('/tasks/:id', id, tasks.get);
// idempotency() again: the router-level one cannot see the file until uploadImage has parsed it.
router.post('/tasks/:id/proof', id, ...uploadImage('screenshot'), validate(v.submitProof), idempotency({ required: true }), tasks.submitProof);
router.get('/history', validate(v.history, 'query'), tasks.history);
router.get('/history/export', validate(v.exportHistory, 'query'), profile.exportHistory);

router.get('/profile', profile.profile);
router.get('/accounts', profile.accounts);
router.get('/accounts/:id', id, profile.account);
router.get('/accounts/:id/transactions/export', id, validate(v.exportTransactions, 'query'), profile.exportTransactions);

router.get('/customers', validate(v.listCustomers, 'query'), bills.customers);
router.post('/bills', idempotency({ required: true }), validate(v.addBill), bills.add);
router.get('/customers/:id/wallet', id, validate(v.wallet, 'query'), bills.wallet);
router.get('/customers/:id/wallet/export', id, validate(v.exportWallet, 'query'), bills.exportWallet);

router.get('/payments', validate(v.listPayments, 'query'), payments.list);
router.get('/payments/:id/screenshot', id, payments.screenshot);
router.post('/payments/:id/approve', idempotency({ required: true }), id, validate(v.noBody), payments.approve);
router.post('/payments/:id/reject', idempotency({ required: true }), id, validate(v.rejectPayment), payments.reject);
router.get('/alerts', validate(v.alerts, 'query'), alerts.list);
router.post('/alerts/read-all', validate(v.noBody), alerts.readAll);
router.post('/alerts/:id/read', id, validate(v.noBody), alerts.read);

module.exports = router;
