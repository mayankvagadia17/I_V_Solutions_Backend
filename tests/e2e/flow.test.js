// Phase 12: the whole business flow over HTTP, as the three apps would drive it.
// Customer and first bill → approve → auto-assign → proof → review → wallet up → payment → review → wallet down,
// with alerts, audit rows, the wallet ledger and reconciliation checked after every step.
const { db, resetDb } = require('../helpers/db');
const { makeUser, bearer, api, newKey } = require('../helpers/api');
const { findWalletMismatches } = require('../../scripts/reconcile-wallet');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const V1 = '/api/v1';

let admin;
const tokens = {};

// JSON request as a role ('admin' or a signed-in token name), always with an idempotency key on writes.
const call = (method, path, body, as = 'admin') => {
  const auth = as === 'admin' ? bearer(admin) : { Authorization: `Bearer ${tokens[as]}` };
  const req = api()[method](V1 + path).set(auth);
  if (method !== 'get') req.set('Idempotency-Key', newKey());
  return body ? req.send(body) : req;
};
const upload = (path, fields, as) => {
  let req = api().post(V1 + path).set({ Authorization: `Bearer ${tokens[as]}`, 'Idempotency-Key': newKey() });
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  return req.attach('screenshot', PNG, { filename: 'shot.png', contentType: 'image/png' });
};
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.req.method} ${res.req.path} → ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
};

// Every alert a user has, oldest first, as types; and the newest audit row for an entity.
const alertTypes = async (userId) => (await db.Notification.findAll({ where: { userId }, order: [['createdAt', 'ASC']] })).map((n) => n.type);
const lastAudit = (entityId) => db.AuditLog.findOne({ where: { entityId }, order: [['createdAt', 'DESC']] });
const billRow = (id) => db.Bill.findByPk(id);
const walletOf = async (customerId) => (await db.Customer.findByPk(customerId)).walletBalancePaise;

// Sign in with a temporary password, change it (forced), sign in again: what a new app user does first.
async function firstSignIn(name, mobile, tempPassword) {
  const first = ok(await api().post(`${V1}/auth/sign-in`).send({ mobile, password: tempPassword }));
  expect(first.user.mustChangePassword).toBe(true);
  tokens[name] = first.token;
  expect((await call('get', '/customer/home', null, name)).status).toBe(403); // blocked until changed (any role)
  ok(await call('post', '/auth/change-password', { currentPassword: tempPassword, newPassword: 'Flow2026pass' }, name));
  const second = ok(await api().post(`${V1}/auth/sign-in`).send({ mobile, password: 'Flow2026pass' }));
  expect(second.user.mustChangePassword).toBe(false);
  tokens[name] = second.token;
  return second.user;
}

beforeAll(async () => {
  await resetDb();
  admin = await makeUser('admin');
});

it('runs a bill from creation to fully repaid', async () => {
  // 1. Admin adds a worker, a business account, a customer and their card.
  const workerUser = ok(await call('post', '/admin/workers', { name: 'Imran Shaikh', mobile: '9123456780', tempPassword: 'Temp1234pass' }), 201);
  expect((await lastAudit(workerUser.id)).action).toBe('worker.created');
  const account = ok(await call('post', '/admin/accounts', { name: 'IVS SBI Current', holderName: 'Suresh Mehta', upiId: 'ivs@sbi', balance: 100000 }), 201);
  const customerUser = ok(await call('post', '/admin/customers', { name: 'Ramesh Patel', mobile: '9988776655', tempPassword: 'Temp1234pass' }), 201);
  expect((await lastAudit(customerUser.id)).action).toBe('customer.created');
  const card = ok(await call('post', `/admin/customers/${customerUser.id}/cards`, { name: 'HDFC Millennia', last4: '4821', chargePercent: 1.5 }), 201);
  expect((await lastAudit(card.id)).action).toBe('card.created');

  const worker = await firstSignIn('worker', '9123456780', 'Temp1234pass');
  const customer = await firstSignIn('customer', '9988776655', 'Temp1234pass');
  expect((await lastAudit(customer.id)).action).toBe('user.password_changed');

  // 2. Admin creates the first bill: ₹45,230 + 1.5% = ₹678.45 → ₹678 (rounded half up) + ₹10 fee → ₹45,918 total.
  let bill = ok(await call('post', `/admin/cards/${card.id}/bills`, { amount: 45230, bankDueDate: '2026-12-20' }), 201);
  expect(bill).toMatchObject({ status: 'waiting_for_approval', amountPaise: 4523000, chargePaise: 67800, feePaise: 1000, totalPaise: 4591800 });
  expect((await lastAudit(bill.id)).action).toBe('bill.created');
  expect(await alertTypes(customer.id)).toEqual(['bill.waiting_approval']);

  // 3. Customer approves: auto-assigned to the only active worker in the same transaction.
  bill = ok(await call('post', `/customer/bills/${bill.id}/approve`, null, 'customer'));
  const row = await billRow(bill.id);
  expect(row).toMatchObject({ status: 'with_worker', taskStatus: 'to_pay', workerId: worker.id });
  const assignAudit = await db.AuditLog.findAll({ where: { entityId: bill.id }, order: [['createdAt', 'ASC']] });
  expect(assignAudit.map((a) => a.action)).toEqual(['bill.created', 'bill.approved', 'bill.assigned']);
  expect(assignAudit[2].actorType).toBe('system');
  expect(await alertTypes(worker.id)).toEqual(['task.assigned']);
  expect(await alertTypes(admin.id)).toEqual(['bill.assigned']);

  // 4. Worker sees the task and uploads proof of the card payment (bill amount, no charge).
  const tasks = await call('get', '/worker/tasks', null, 'worker');
  expect(tasks.body.data.map((t) => t.id)).toEqual([bill.id]);
  const { proof, task } = ok(await upload(`/worker/tasks/${bill.id}/proof`, {
    amount: '45230', paidFromAccountId: account.id, referenceId: 'hdfc2612051234', paidAt: new Date().toISOString(),
  }, 'worker'), 201);
  expect(proof.referenceId).toBe('HDFC2612051234');
  expect(task.taskStatus).toBe('proof_sent');
  expect(await billRow(bill.id)).toMatchObject({ status: 'proof_to_review', taskStatus: 'proof_sent' });
  expect((await lastAudit(proof.id)).action).toBe('proof.submitted');
  expect(await alertTypes(admin.id)).toEqual(['bill.assigned', 'proof.submitted']);
  expect(await walletOf(customer.id)).toBe(0);

  // 5. Admin approves the proof: bill due, wallet up by bill + charge.
  const queue = await call('get', '/admin/proofs');
  expect(queue.body.data.map((p) => p.id)).toEqual([proof.id]);
  ok(await call('post', `/admin/proofs/${proof.id}/approve`));
  expect(await billRow(bill.id)).toMatchObject({ status: 'due', taskStatus: 'verified' });
  expect(await walletOf(customer.id)).toBe(-4591800);
  expect((await lastAudit(proof.id)).action).toBe('proof.approved');
  expect(await alertTypes(worker.id)).toEqual(['task.assigned', 'proof.approved']);
  expect(await alertTypes(customer.id)).toEqual(['bill.waiting_approval', 'bill.due']);
  expect(await findWalletMismatches(db.sequelize)).toEqual([]);

  // 6. Customer opens the pay screen and uploads the payment.
  const screen = ok(await call('get', `/customer/bills/${bill.id}/pay`, null, 'customer'));
  expect(screen.amountToPayPaise).toBe(4591800);
  expect(screen.accounts.map((a) => a.id)).toEqual([account.id]);
  const payment = ok(await upload(`/customer/bills/${bill.id}/payments`, {
    amount: String(screen.amountToPayPaise / 100), accountId: account.id, referenceId: 'UPI434512876901',
  }, 'customer'), 201);
  expect(payment.status).toBe('under_review');
  expect((await lastAudit(payment.id)).action).toBe('payment.submitted');
  expect((await alertTypes(admin.id)).at(-1)).toBe('payment.submitted');

  // 7. Admin approves the payment: wallet down to zero, bill paid.
  ok(await call('post', `/admin/payments/${payment.id}/approve`));
  expect(await billRow(bill.id)).toMatchObject({ status: 'paid' });
  expect(await walletOf(customer.id)).toBe(0);
  expect((await lastAudit(payment.id)).action).toBe('payment.approved');
  expect(await alertTypes(customer.id)).toEqual(['bill.waiting_approval', 'bill.due', 'payment.approved']);

  // The ledger tells the same story, and reconciliation agrees.
  const ledger = await call('get', '/customer/wallet', null, 'customer');
  expect(ledger.body.data.map((e) => [e.type, e.amountPaise, e.balanceAfterPaise])).toEqual([
    ['payment_received', 4591800, 0],
    ['bill_paid', -4591800, -4591800],
  ]);
  expect(await findWalletMismatches(db.sequelize)).toEqual([]);

  // Every status change is in the bill's history, in order.
  const history = await db.BillStatusHistory.findAll({ where: { billId: bill.id }, order: [['createdAt', 'ASC']] });
  expect(history.map((h) => h.toStatus)).toEqual(['waiting_for_approval', 'with_worker', 'proof_to_review', 'due', 'paid']);

  // The apps' home screens agree.
  const home = ok(await call('get', '/admin/home'));
  expect(home).toMatchObject({ pendingPaise: 0 });
  expect(ok(await call('get', '/customer/home', null, 'customer'))).toMatchObject({ walletBalancePaise: 0, billsInProgress: 0, overdue: { count: 0 } });
  expect(ok(await call('get', '/worker/profile', null, 'worker')).counts).toMatchObject({ open: 0, done: 1 });
});
