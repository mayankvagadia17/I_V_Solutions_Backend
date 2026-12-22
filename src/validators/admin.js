const Joi = require('joi');
const { mobile, password, name, uuid, idParam, status, last4, reason, date, rupees, billAmount, percent, listQuery, search, noBody, billStatus, month, BILL_SORT, alertsQuery, dateRange, exportPeriod, walletQuery } = require('./common');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REPORT_DAYS = 366;

const userList = (extraSort = []) => listQuery(['name', 'createdAt', ...extraSort], { status, search });
const userUpdate = Joi.object({ name, mobile, status }).min(1);

const cardName = Joi.string().trim().min(2).max(60);
const accountName = Joi.string().trim().min(2).max(60);
const upiId = Joi.string().trim().lowercase().pattern(/^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,63}$/).max(100)
  .messages({ 'string.pattern.base': '"{#label}" must look like name@bank' });

module.exports = {
  idParam,

  createUser: Joi.object({ name: name.required(), mobile: mobile.required(), tempPassword: password.required() }),
  resetPassword: Joi.object({ tempPassword: password.required() }),

  listCustomers: userList(['walletBalance']),
  updateCustomer: userUpdate,

  listWorkers: userList(['openTaskCount']),
  updateWorker: userUpdate,
  workerReport: Joi.object({ from: date.required(), to: date.required() }).custom((v, h) => {
    const days = (Date.parse(v.to) - Date.parse(v.from)) / DAY_MS;
    if (days < 0) return h.message({ custom: '"to" must be on or after "from"' });
    if (days >= MAX_REPORT_DAYS) return h.message({ custom: `The range can be at most ${MAX_REPORT_DAYS} days` });
    return v;
  }),

  createCard: Joi.object({ name: cardName.required(), last4: last4.required(), chargePercent: percent.required(), holderName: name.allow(null), holderMobile: mobile.allow(null) }),
  updateCard: Joi.object({ name: cardName, chargePercent: percent, status, holderName: name.allow(null), holderMobile: mobile.allow(null) }).min(1),

  listBills: listQuery(BILL_SORT, { status: billStatus, customerId: uuid, workerId: uuid, cardId: uuid, month, unassigned: Joi.boolean(), search }),
  alerts: alertsQuery,
  auditLog: dateRange(listQuery(['createdAt'], {
    entityType: Joi.string().valid('user', 'card', 'account', 'bill', 'worker_proof', 'customer_payment'),
    entityId: uuid,
    actorId: uuid,
    actorType: Joi.string().valid('admin', 'customer', 'worker', 'system'),
    action: Joi.string().max(60).pattern(/^[a-z_]+\.[a-z_]+$/),
  })),

  createBill: Joi.object({ amount: billAmount.required(), bankDueDate: date.required() }),
  editBill: Joi.object({ amount: billAmount, bankDueDate: date }).min(1),
  changeWorker: Joi.object({ workerId: uuid.required() }),

  listProofs: listQuery(['createdAt'], { status: Joi.string().valid('submitted', 'approved', 'rejected').default('submitted') }, 'createdAt'),
  rejectProof: Joi.object({ reason: reason.required() }),
  listPayments: listQuery(['createdAt'], { status: Joi.string().valid('under_review', 'verified', 'rejected').default('under_review') }, 'createdAt'),
  rejectPayment: Joi.object({ reason: reason.required() }),
  wallet: walletQuery,
  exportWallet: exportPeriod,
  noBody,

  listAccounts: listQuery(['name', 'createdAt'], { status }, 'name'),
  exportTransactions: Joi.object({ period: Joi.string().valid('today', 'week', 'month', 'all').default('all') }),
  createAccount: Joi.object({
    name: accountName.required(),
    holderName: name.required(),
    bankName: Joi.string().trim().min(2).max(60),
    accountLast4: last4,
    upiId,
    balance: rupees.default(0),
  }),
  // Changing the balance needs a reason, which goes into the audit log.
  updateAccount: Joi.object({
    name: accountName,
    holderName: name,
    bankName: Joi.string().trim().min(2).max(60).allow(null),
    accountLast4: last4.allow(null),
    upiId: upiId.allow(null),
    status,
    balance: rupees,
    reason: reason.when('balance', { is: Joi.exist(), then: Joi.required(), otherwise: Joi.forbidden() }),
  }).min(1),
};
