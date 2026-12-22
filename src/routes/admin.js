const { Router } = require('express');
const auth = require('../middlewares/auth');
const requireRole = require('../middlewares/requireRole');
const requirePasswordChanged = require('../middlewares/requirePasswordChanged');
const idempotency = require('../middlewares/idempotency');
const validate = require('../middlewares/validate');
const { uploadImage } = require('../middlewares/upload');
const { ROLES } = require('../utils/constants');
const v = require('../validators/admin');
const users = require('../controllers/admin/usersController');
const customers = require('../controllers/admin/customersController');
const workers = require('../controllers/admin/workersController');
const accounts = require('../controllers/admin/accountsController');
const bills = require('../controllers/admin/billsController');
const proofs = require('../controllers/admin/proofsController');
const payments = require('../controllers/admin/paymentsController');
const home = require('../controllers/admin/homeController');
const alerts = require('../controllers/alertsController');

const router = Router();
router.use(auth, requireRole(ROLES.ADMIN), requirePasswordChanged, idempotency());

const id = validate(v.idParam, 'params');

router.get('/home', home.home);
router.get('/audit-log', validate(v.auditLog, 'query'), home.auditLog);
router.get('/alerts', validate(v.alerts, 'query'), alerts.list);
router.post('/alerts/read-all', validate(v.noBody), alerts.readAll);
router.post('/alerts/:id/read', id, validate(v.noBody), alerts.read);

router.post('/users/:id/reset-password', id, validate(v.resetPassword), users.resetPassword);

router.get('/customers', validate(v.listCustomers, 'query'), customers.list);
router.post('/customers', validate(v.createUser), users.createCustomer);
router.get('/customers/:id', id, customers.get);
router.get('/customers/:id/wallet', id, validate(v.wallet, 'query'), customers.wallet);
router.get('/customers/:id/wallet/export', id, validate(v.exportWallet, 'query'), customers.exportWallet);
router.patch('/customers/:id', id, validate(v.updateCustomer), customers.update);
router.post('/customers/:id/cards', id, validate(v.createCard), customers.addCard);
router.patch('/cards/:id', id, validate(v.updateCard), customers.updateCard);
router.post('/cards/:id/bills', idempotency({ required: true }), id, validate(v.createBill), bills.create);

router.get('/bills', validate(v.listBills, 'query'), bills.list);
router.get('/bills/:id', id, bills.get);
router.patch('/bills/:id', id, validate(v.editBill), bills.edit);
router.patch('/bills/:id/worker', idempotency({ required: true }), id, validate(v.changeWorker), bills.changeWorker);

// Review queue: oldest first by default.
router.get('/proofs', validate(v.listProofs, 'query'), proofs.list);
router.get('/proofs/:id/screenshot', id, proofs.screenshot);
router.post('/proofs/:id/approve', idempotency({ required: true }), id, validate(v.noBody), proofs.approve);
router.post('/proofs/:id/reject', idempotency({ required: true }), id, validate(v.rejectProof), proofs.reject);

// Review queue: oldest first by default.
router.get('/payments', validate(v.listPayments, 'query'), payments.list);
router.get('/payments/:id/screenshot', id, payments.screenshot);
router.post('/payments/:id/approve', idempotency({ required: true }), id, validate(v.noBody), payments.approve);
router.post('/payments/:id/reject', idempotency({ required: true }), id, validate(v.rejectPayment), payments.reject);

router.get('/workers', validate(v.listWorkers, 'query'), workers.list);
router.post('/workers', validate(v.createUser), users.createWorker);
router.patch('/workers/:id', id, validate(v.updateWorker), workers.update);
router.get('/workers/:id/report', id, validate(v.workerReport, 'query'), workers.report);

router.get('/accounts', validate(v.listAccounts, 'query'), accounts.list);
router.post('/accounts', validate(v.createAccount), accounts.create);
router.get('/accounts/:id', id, accounts.get);
router.patch('/accounts/:id', id, validate(v.updateAccount), accounts.update);
router.get('/accounts/:id/qr', id, accounts.qr);
router.get('/accounts/:id/transactions/export', id, validate(v.exportTransactions, 'query'), accounts.exportTransactions);
// idempotency() again: the router-level one cannot see the file until uploadImage has parsed it.
router.post('/accounts/:id/qr', id, ...uploadImage('qr'), idempotency(), accounts.uploadQr);

module.exports = router;
