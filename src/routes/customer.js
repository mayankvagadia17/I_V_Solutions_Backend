const { Router } = require('express');
const auth = require('../middlewares/auth');
const requireRole = require('../middlewares/requireRole');
const requirePasswordChanged = require('../middlewares/requirePasswordChanged');
const idempotency = require('../middlewares/idempotency');
const validate = require('../middlewares/validate');
const { ROLES } = require('../utils/constants');
const v = require('../validators/customer');
const bills = require('../controllers/customer/billsController');

const router = Router();
router.use(auth, requireRole(ROLES.CUSTOMER), requirePasswordChanged, idempotency());

const id = validate(v.idParam, 'params');
const keyed = idempotency({ required: true });

router.post('/bills', keyed, validate(v.addBill), bills.add);
router.post('/bills/:id/approve', keyed, id, validate(v.noBody), bills.approve);
router.post('/bills/:id/decline', keyed, id, validate(v.declineBill), bills.decline);

// TODO: customer reads, pay screen and payments (Phases 6–7).

module.exports = router;
