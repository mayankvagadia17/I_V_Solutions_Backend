// Generates docs/postman/*.json (and the sample image the uploads use) from the list below.
// The collection is one runnable flow, in order: it creates its own customer, worker, account and bill,
// saves each id for the next request, and checks every response. Run it all with `npm run postman:run`.
// Usage: npm run postman — then check the diff.
const fs = require('fs');
const path = require('path');

const OUT = path.resolve(__dirname, '../docs/postman');
const SAMPLE = 'sample.png'; // uploads read it from the working directory (newman --working-dir docs/postman)
const ID_VARS = ['customerId', 'cardId', 'billId', 'proofId', 'paymentId', 'accountId', 'workerId', 'alertId'];
const PLACEHOLDER_ID = '00000000-0000-4000-8000-000000000001';

// r(as, name, method, path, description, extra)
//   as: 'admin' | 'worker' | 'customer' | null (no auth)
//   extra: { body, form, status (default 200, 201 for creates), save: { variable: 'expression on b (the JSON body)' },
//            checks: [test lines], pre: [pre-request lines], test: 'image' | 'signIn' }
const r = (as, name, method, p, desc, extra = {}) => ({ as, name, method, path: p, desc, ...extra });
const file = (key) => ({ key, type: 'file', src: SAMPLE });
const text = (key, value) => ({ key, value, type: 'text' });
const freshMobile = (variable, first) => `pm.collectionVariables.set('${variable}', '${first}' + String(Date.now()).slice(-9));`;

const flow = {
  '1 · Start': [
    r(null, 'Health check', 'GET', '/health', 'Liveness: the process is up. No database call.', { test: 'health' }),
    r(null, 'Ready check', 'GET', '/ready', 'Readiness: 200 when the database answers, 503 when it does not.', { test: 'health' }),
    r(null, 'Sign in (Admin)', 'POST', '/auth/sign-in', 'Sign in as admin; saves adminToken.', { body: { mobile: '9876543210', password: '{{adminPassword}}' }, test: 'signIn', save: { adminToken: 'b.data.token' } }),
    r(null, 'Sign in (Worker)', 'POST', '/auth/sign-in', 'Sign in as the demo worker; saves workerToken (replaced by the new worker in step 5).', { body: { mobile: '9123456780', password: '{{workerPassword}}' }, test: 'signIn', save: { workerToken: 'b.data.token' } }),
    r(null, 'Sign in (Customer)', 'POST', '/auth/sign-in', 'Sign in as the demo customer; saves customerToken (replaced by the new customer in step 3).', { body: { mobile: '9988776655', password: '{{customerPassword}}' }, test: 'signIn', save: { customerToken: 'b.data.token' } }),
    r('admin', 'Me', 'GET', '/auth/me', 'Signed-in user profile. Read-only.', { checks: ["pm.test('no secrets', () => pm.expect(b.data).to.not.have.property('passwordHash'));"] }),
    r('admin', 'Register push token', 'POST', '/auth/push-token', 'Register this device for FCM push.', { body: { token: 'postman-{{$guid}}', platform: 'android' } }),
  ],
  '2 · Admin setup': [
    r('admin', 'Home summary', 'GET', '/admin/home', 'Needs action (proofs, payments, bills without a worker, declined), bills per status, pending (owed), given out, received, profit, overdue.'),
    r('admin', 'Create account', 'POST', '/admin/accounts', 'Add a business account (bank / UPI). 409 UPI_TAKEN for a UPI ID already used.', {
      body: { name: 'I V Solutions SBI Current', holderName: 'Suresh Mehta', upiId: 'ivs{{$timestamp}}{{$randomInt}}@sbi', bankName: 'SBI', accountLast4: '7702', balance: 125000.0 },
      save: { accountId: 'b.data.id' },
    }),
    r('admin', 'Update account', 'PATCH', '/admin/accounts/{{accountId}}', 'Update account or set active/inactive. A balance change needs a reason and is audited with before/after.', { body: { balance: 171908.45, reason: 'Bank statement 7 Dec' } }),
    r('admin', 'Upload account QR', 'POST', '/admin/accounts/{{accountId}}/qr', 'Upload or replace the UPI QR image (JPG/PNG/WEBP checked by content, max 5 MB).', { form: [file('qr')] }),
    r('admin', 'Account QR image', 'GET', '/admin/accounts/{{accountId}}/qr', 'The QR image itself. Private: admins only, never cached.', { test: 'image' }),
    r('admin', 'Account detail', 'GET', '/admin/accounts/{{accountId}}', 'Account with its 20 most recent transactions (worker proofs paid from it, customer payments to it).'),
    r('admin', 'List accounts', 'GET', '/admin/accounts?status=active&sort=name&page=1&pageSize=20', 'Business accounts with manual balance and QR link. sort: name, createdAt.'),
    r('admin', 'Create customer', 'POST', '/admin/customers', 'Create a customer with a temporary password (must change at first sign-in). Saves customerId.', {
      pre: [freshMobile('customerMobile', '7')],
      body: { name: 'Kavita Joshi', mobile: '{{customerMobile}}', tempPassword: '{{tempPassword}}' },
      save: { customerId: 'b.data.id' },
    }),
    r('admin', 'List customers', 'GET', '/admin/customers?search=Kavita&status=active&sort=-createdAt&page=1&pageSize=20', 'Search (name or mobile start) and list customers with amount owed. sort: name, createdAt, walletBalance (prefix - for descending).'),
    r('admin', 'Customer detail', 'GET', '/admin/customers/{{customerId}}', 'Customer with cards, recent bills and wallet balance.'),
    r('admin', 'Update customer', 'PATCH', '/admin/customers/{{customerId}}', 'Edit name, mobile or status (audited). Deactivating revokes their tokens; nothing is ever deleted.', { body: { name: 'Kavita R. Joshi' } }),
    r('admin', 'Add card', 'POST', '/admin/customers/{{customerId}}/cards', 'Add a card: name and last 4 digits only. 409 CARD_EXISTS for a duplicate.', { body: { name: 'HDFC Millennia', last4: '4821', chargePercent: 1.5 }, save: { cardId: 'b.data.id' } }),
    r('admin', 'Update card', 'PATCH', '/admin/cards/{{cardId}}', 'Change card name, charge % or status (audited). A new % applies to bills created afterwards.', { body: { chargePercent: 1.75 } }),
    r('admin', 'List workers', 'GET', '/admin/workers?status=active&sort=name&page=1&pageSize=20', 'Workers with open task counts. sort: name, createdAt, openTaskCount.'),
  ],
  "3 · New customer's first sign-in": [
    r(null, 'Sign in (new customer, temporary password)', 'POST', '/auth/sign-in', 'A temporary password signs in but only /auth works until it is changed.', {
      body: { mobile: '{{customerMobile}}', password: '{{tempPassword}}' },
      test: 'signIn',
      save: { customerToken: 'b.data.token' },
      checks: ["pm.test('must change password', () => pm.expect(b.data.user.mustChangePassword).to.equal(true));"],
    }),
    r('customer', 'Change password', 'POST', '/auth/change-password', 'Change own password. Revokes every token: sign in again with the new password.', { body: { currentPassword: '{{tempPassword}}', newPassword: '{{newPassword}}' } }),
    r(null, 'Sign in (new customer)', 'POST', '/auth/sign-in', 'Sign in with the new password; saves customerToken.', { body: { mobile: '{{customerMobile}}', password: '{{newPassword}}' }, test: 'signIn', save: { customerToken: 'b.data.token' } }),
  ],
  '4 · First bill': [
    r('admin', 'Create first bill', 'POST', '/admin/cards/{{cardId}}/bills', 'First bill for a card: charge rate copied from the card, repay date = bank due date. Waits for the customer; notifies them.', {
      body: { amount: 45230.0, bankDueDate: '2026-12-20' },
      save: { billId: 'b.data.id' },
      checks: ["pm.test('waits for the customer', () => pm.expect(b.data.status).to.equal('waiting_for_approval'));"],
    }),
    r('customer', 'Bill detail (customer)', 'GET', '/customer/bills/{{billId}}', 'Own bill with card (name, last 4), amount still owed and own payments.'),
    r('customer', 'Decline bill', 'POST', '/customer/bills/{{billId}}/decline', 'Decline a waiting bill with a reason; the admin is alerted.', { body: { reason: 'Amount is wrong, statement shows ₹46,100.00' } }),
    r('admin', 'Edit bill', 'PATCH', '/admin/bills/{{billId}}', 'Edit amount or due date. Any edit of a declined bill, or an amount change after approval, sends it back for customer approval. 409 INVALID_STATE once proof is sent.', {
      body: { amount: 46100.0, bankDueDate: '2026-12-22' },
      save: { billAmount: 'b.data.amountPaise / 100' },
      checks: ["pm.test('back to the customer', () => pm.expect(b.data.status).to.equal('waiting_for_approval'));"],
    }),
    r('customer', 'Approve bill', 'POST', '/customer/bills/{{billId}}/approve', 'Approve a waiting bill; the worker with the fewest open tasks is assigned in the same transaction. No active worker: stays with_worker unassigned and the admin is alerted.', {
      checks: ["pm.test('with a worker', () => pm.expect(b.data.status).to.equal('with_worker'));"],
    }),
    r('admin', 'Create worker', 'POST', '/admin/workers', 'Create a worker with a temporary password (must change at first sign-in). Saves workerId.', {
      pre: [freshMobile('workerMobile', '6')],
      body: { name: 'Sunil Yadav', mobile: '{{workerMobile}}', tempPassword: '{{tempPassword}}' },
      save: { workerId: 'b.data.id' },
    }),
    r('admin', 'Update worker', 'PATCH', '/admin/workers/{{workerId}}', 'Edit name, mobile or status (audited). 409 WORKER_HAS_OPEN_TASKS when deactivating a worker with open tasks.', { body: { name: 'Sunil K. Yadav' } }),
    r('admin', 'Change worker', 'PATCH', '/admin/bills/{{billId}}/worker', 'Give a with_worker bill to another active worker (or assign one left without a worker). New task starts at to_pay; both workers notified.', { body: { workerId: '{{workerId}}' } }),
    r('admin', 'Bill detail', 'GET', '/admin/bills/{{billId}}', 'Bill with customer, worker, amount still owed, every proof and payment (with screenshot links) and the status history.', {
      checks: ["pm.test('given to the new worker', () => pm.expect(b.data.worker.id).to.equal(pm.collectionVariables.get('workerId')));"],
    }),
  ],
  '5 · Worker pays the card': [
    r(null, 'Sign in (new worker, temporary password)', 'POST', '/auth/sign-in', 'Temporary password: only /auth works until it is changed.', { body: { mobile: '{{workerMobile}}', password: '{{tempPassword}}' }, test: 'signIn', save: { workerToken: 'b.data.token' } }),
    r('worker', 'Change password (worker)', 'POST', '/auth/change-password', 'Forced change at first sign-in.', { body: { currentPassword: '{{tempPassword}}', newPassword: '{{newPassword}}' } }),
    r(null, 'Sign in (new worker)', 'POST', '/auth/sign-in', 'Sign in with the new password; saves workerToken.', { body: { mobile: '{{workerMobile}}', password: '{{newPassword}}' }, test: 'signIn', save: { workerToken: 'b.data.token' } }),
    r('worker', 'List tasks', 'GET', '/worker/tasks?status=to_pay&sort=bankDueDate&page=1&pageSize=20', 'Own open tasks (to_pay, proof_sent, rejected), earliest bank due date first. sort: bankDueDate, assignedAt.', {
      checks: ["pm.test('has the bill', () => pm.expect(b.data.map((t) => t.id)).to.include(pm.collectionVariables.get('billId')));"],
    }),
    r('worker', 'Task detail', 'GET', '/worker/tasks/{{billId}}', 'Own task: bill amount, bank due date, card (name, last 4), customer name, last reject reason.'),
    r('worker', 'Submit proof', 'POST', '/worker/tasks/{{billId}}/proof', 'Upload card payment proof: screenshot, amount (= bill amount, no charge), paid-from account, reference ID (unique), time paid, note. 400 AMOUNT_MISMATCH, 409 DUPLICATE_REFERENCE.', {
      form: [file('screenshot'), text('amount', '{{billAmount}}'), text('paidFromAccountId', '{{accountId}}'), text('referenceId', 'HDFC{{$timestamp}}{{$randomInt}}'), text('paidAt', '{{$isoTimestamp}}'), text('note', 'Paid via net banking')],
      save: { proofId: 'b.data.proof.id' },
    }),
    r('admin', 'Proofs to review', 'GET', '/admin/proofs?status=submitted&sort=createdAt&page=1&pageSize=20', 'Worker proofs by status (submitted by default), oldest first, with worker, account, bill and a private screenshot link.'),
    r('admin', 'Proof screenshot', 'GET', '/admin/proofs/{{proofId}}/screenshot', 'The proof screenshot itself. Private: admins only, never cached.', { test: 'image' }),
    r('admin', 'Reject proof', 'POST', '/admin/proofs/{{proofId}}/reject', 'Reject proof with a reason: task back to the worker as rejected; they upload a new proof.', { body: { reason: 'Screenshot is cut off, reference ID not visible' } }),
    r('worker', 'Submit proof (again)', 'POST', '/worker/tasks/{{billId}}/proof', 'A rejected task takes a new proof with a new reference ID.', {
      form: [file('screenshot'), text('amount', '{{billAmount}}'), text('paidFromAccountId', '{{accountId}}'), text('referenceId', 'HDFC{{$timestamp}}{{$randomInt}}'), text('paidAt', '{{$isoTimestamp}}')],
      save: { proofId: 'b.data.proof.id' },
    }),
    r('admin', 'Approve proof', 'POST', '/admin/proofs/{{proofId}}/approve', 'Approve proof in one transaction: proof approved, task verified, bill due, wallet up by bill + charge, audit; worker and customer notified. A second tap is 409 INVALID_STATE.', {
      checks: ["pm.test('bill is due', () => pm.expect(b.data.bill.status).to.equal('due'));"],
    }),
    r('worker', 'History', 'GET', '/worker/history?page=1&pageSize=20', 'Own approved proofs by review time; from/to are India-time dates (optional).'),
    r('worker', 'Accounts (worker)', 'GET', '/worker/accounts', 'Active business accounts with balances: the "paid from" choice on a proof and the read-only accounts screen.'),
    r('worker', 'Account ledger (worker)', 'GET', '/worker/accounts/{{accountId}}', 'Read-only: one account with its balance and recent money in (customer payments) and out (card bills paid). No QR link. CSV: /worker/accounts/:id/transactions/export?period=today|week|month|all.'),
    r('worker', 'Customers to add a bill for', 'GET', '/worker/customers?page=1&pageSize=20', 'Active customers (name, mobile) with their active cards. A bill for one is added with POST /worker/bills {customerId, cardId or card, amount, bankDueDate}: waits for the customer to approve like an admin bill (approve assigns it); admins alerted, customer asked to approve.'),
    r('worker', 'Profile (worker)', 'GET', '/worker/profile', 'Name, mobile and counts: to pay, proof sent, rejected, open, done. Read-only.'),
    r('admin', 'Worker report', 'GET', '/admin/workers/{{workerId}}/report?from=2026-12-01&to=2027-11-30', 'India-time date range (max 366 days): tasks done, amount paid, rejections, average hours to proof, open tasks.'),
  ],
  '6 · Customer repays': [
    r('customer', 'Home summary (customer)', 'GET', '/customer/home', 'Amount owed, bills to approve, bills in progress, next bill to pay, overdue, unread alerts.'),
    r('customer', 'List bills (customer)', 'GET', '/customer/bills?status=due&page=1&pageSize=20', 'Own bills. Filters: status, cardId. sort: createdAt, bankDueDate, repayDueDate, total.'),
    r('customer', 'Pay screen', 'GET', '/customer/bills/{{billId}}/pay', 'Own due / overdue bill: amount still owed (bill + charge), any payment under review, and every active account with its QR link.', {
      save: { payAmount: 'b.data.amountToPayPaise / 100' },
    }),
    r('customer', 'Account QR image (customer)', 'GET', '/customer/accounts/{{accountId}}/qr', 'QR image of an active business account, for the pay screen.', { test: 'image' }),
    r('customer', 'Upload payment', 'POST', '/customer/bills/{{billId}}/payments', 'Upload payment: screenshot, amount (= amount to pay while part payments are off), account paid to, reference ID (unique). One payment under review per bill.', {
      form: [file('screenshot'), text('referenceId', 'UPI{{$timestamp}}{{$randomInt}}'), text('amount', '{{payAmount}}'), text('accountId', '{{accountId}}')],
      save: { paymentId: 'b.data.id' },
    }),
    r('admin', 'Payments to review', 'GET', '/admin/payments?status=under_review&sort=createdAt&page=1&pageSize=20', 'Customer payments by status (under_review by default), oldest first, with account, bill and a private screenshot link.'),
    r('admin', 'Payment screenshot', 'GET', '/admin/payments/{{paymentId}}/screenshot', 'The payment screenshot itself. Private: admins only, never cached.', { test: 'image' }),
    r('worker', 'Payments to review (worker)', 'GET', '/worker/payments?status=under_review&sort=createdAt&page=1&pageSize=20', 'Workers review customer payments like an admin: same list, screenshot at /worker/payments/:id/screenshot, POST /worker/payments/:id/approve and /reject {reason}. First reviewer wins; a later one gets 409 INVALID_STATE.'),
    r('worker', 'Payment screenshot (worker)', 'GET', '/worker/payments/{{paymentId}}/screenshot', 'The payment screenshot for a worker. Private, never cached.', { test: 'image' }),
    r('admin', 'Reject payment', 'POST', '/admin/payments/{{paymentId}}/reject', 'Reject payment with a reason. Final: the bill stays due / overdue and the customer uploads a new payment.', { body: { reason: 'Reference ID not found in the bank statement' } }),
    r('customer', 'Upload payment (again)', 'POST', '/customer/bills/{{billId}}/payments', 'After a rejection the customer uploads a new payment with a new reference ID.', {
      form: [file('screenshot'), text('referenceId', 'UPI{{$timestamp}}{{$randomInt}}'), text('amount', '{{payAmount}}'), text('accountId', '{{accountId}}')],
      save: { paymentId: 'b.data.id' },
    }),
    r('admin', 'Approve payment', 'POST', '/admin/payments/{{paymentId}}/approve', 'Approve payment in one transaction: payment verified, wallet down by the payment, bill paid (once nothing is owed), audit; customer notified. A second tap is 409 INVALID_STATE.', {
      checks: ["pm.test('bill is paid', () => pm.expect(b.data.bill.status).to.equal('paid'));"],
    }),
    r('customer', 'Wallet', 'GET', '/customer/wallet?page=1&pageSize=20', 'Balance owed and the ledger, newest first: + bill paid for you, − payment received.', {
      checks: ["pm.test('two ledger lines for this bill', () => pm.expect(b.data.filter((e) => e.billId === pm.collectionVariables.get('billId'))).to.have.length(2));"],
    }),
    r('admin', 'Customer wallet (admin)', 'GET', '/admin/customers/{{customerId}}/wallet?page=1&pageSize=20', 'Any customer\u2019s balance and ledger, newest first. CSV: /admin/customers/:id/wallet/export?period=today|week|month|all.'),
    r('worker', 'Customer wallet (worker)', 'GET', '/worker/customers/{{customerId}}/wallet?page=1&pageSize=20', 'Read-only: the same ledger and balance for a worker. CSV: /worker/customers/:id/wallet/export?period=...'),
  ],
  '7 · Alerts and reads': [
    r('admin', 'List bills', 'GET', '/admin/bills?status=paid&sort=-createdAt&page=1&pageSize=20', 'Filters: status, customerId, workerId, cardId, month (YYYY-MM of bank due date), unassigned=true, search (customer name part, mobile start or card last 4). sort: createdAt, bankDueDate, repayDueDate, total.'),
    r('admin', 'Audit log', 'GET', '/admin/audit-log?entityType=bill&page=1&pageSize=50', 'Read-only audit trail, newest first. Filters: entityType, entityId, actorId, actorType, action, from/to (India-time dates).'),
    r('admin', 'Alerts', 'GET', '/admin/alerts?unread=false&page=1&pageSize=20', 'Own alerts, newest first, with unreadCount. ?unread=true for unread only.', { save: { alertId: 'b.data[0].id' } }),
    r('admin', 'Mark alert read', 'POST', '/admin/alerts/{{alertId}}/read', 'Mark one own alert read (repeat keeps the first read time).'),
    r('admin', 'Mark all alerts read', 'POST', '/admin/alerts/read-all', 'Mark every own unread alert read; returns how many.'),
    r('customer', 'Alerts (customer)', 'GET', '/customer/alerts?unread=false&page=1&pageSize=20', 'Own alerts, newest first, with unreadCount.', { save: { alertId: 'b.data[0].id' } }),
    r('customer', 'Mark alert read (customer)', 'POST', '/customer/alerts/{{alertId}}/read', 'Mark one own alert read.'),
    r('customer', 'Mark all alerts read (customer)', 'POST', '/customer/alerts/read-all', 'Mark every own unread alert read.'),
    r('customer', 'Profile (customer)', 'GET', '/customer/profile', 'Name, mobile and cards (name, last 4, charge %, status). Read-only.'),
    r('worker', 'Alerts (worker)', 'GET', '/worker/alerts?unread=false&page=1&pageSize=20', 'Own alerts, newest first, with unreadCount.', { save: { alertId: 'b.data[0].id' } }),
    r('worker', 'Mark alert read (worker)', 'POST', '/worker/alerts/{{alertId}}/read', 'Mark one own alert read.'),
    r('worker', 'Mark all alerts read (worker)', 'POST', '/worker/alerts/read-all', 'Mark every own unread alert read.'),
  ],
  '8 · Wrap-up': [
    r('admin', 'Deactivate worker', 'PATCH', '/admin/workers/{{workerId}}', 'Deactivate a worker with no open tasks (this run\'s worker); revokes their tokens.', { body: { status: 'inactive' } }),
    r('customer', "Add this month's bill", 'POST', '/customer/bills', "Add this month's bill for an own active card: amount and bank due date only. Counts as approval and is auto-assigned at once.", {
      body: { cardId: '{{cardId}}', amount: 38750.5, bankDueDate: '2027-01-18' },
      checks: ["pm.test('auto-assigned', () => pm.expect(b.data.status).to.equal('with_worker'));"],
    }),
    r('customer', 'Add own card', 'POST', '/customer/cards', 'Customer adds a card: active at once at CUSTOMER_CARD_RATE (1.5%); the admins are alerted.', {
      body: { name: 'SBI SimplyClick', last4: '7788', holderName: 'Sunita Patel', holderMobile: '9123456780' },
      checks: ["pm.test('active', () => pm.expect(b.data.status).to.equal('active'));", "pm.collectionVariables.set('ownCardId', b.data.id);"],
    }),
    r('customer', 'Add bill with a new card', 'POST', '/customer/bills', 'A bill with the card typed in (bank name, last 4, holder name, holder mobile) instead of cardId: the card is found by bank name + last 4 or created at 1.5%, then the bill goes to a worker.', {
      body: { card: { name: 'ICICI Amazon Pay', last4: '9911', holderName: 'Sunita Patel', holderMobile: '9123456780' }, amount: 5000, bankDueDate: '2027-01-20' },
      checks: ["pm.test('holder on bill', () => pm.expect(b.data.card.holderName).to.equal('Sunita Patel'));"],
    }),
    r('customer', 'Deactivate own card', 'POST', '/customer/cards/{{ownCardId}}/deactivate', 'Customer deactivates an own card: open bills carry on, no new bills; only an admin reactivates. The admins are alerted.', {
      status: 200,
      checks: ["pm.test('inactive', () => pm.expect(b.data.status).to.equal('inactive'));"],
    }),
    r('admin', 'Reset user password', 'POST', '/admin/users/{{customerId}}/reset-password', 'Forgot password: set a temporary password for a worker or customer; revokes their tokens.', { body: { tempPassword: '{{tempPassword}}' } }),
  ],
};

const tokenOf = { admin: 'adminToken', worker: 'workerToken', customer: 'customerToken' };

function tests(item) {
  const created = item.method === 'POST' && !/\/(approve|decline|reject|read|read-all|sign-in|change-password|reset-password|push-token|qr)$/.test(item.path);
  const status = item.status ?? (created ? 201 : 200);
  const lines = [`pm.test('status is ${status}', () => pm.response.to.have.status(${status}));`];
  if (item.test === 'image') {
    lines.push("pm.test('is an image', () => pm.expect(pm.response.headers.get('Content-Type')).to.match(/^image\\//));");
    return lines;
  }
  lines.push('const b = pm.response.json();');
  if (item.test === 'health') lines.push("pm.test('has a status', () => pm.expect(b).to.have.property('status'));");
  else lines.push("pm.test('JSON with data', () => pm.expect(b).to.have.property('data'));");
  if (item.test === 'signIn') lines.push("pm.test('token, and no secrets', () => { pm.expect(b.data).to.have.property('token'); pm.expect(b.data.user).to.not.have.property('passwordHash'); });");
  lines.push(...(item.checks || []));
  for (const [variable, expr] of Object.entries(item.save || {})) {
    lines.push(`if (pm.response.code < 300) pm.collectionVariables.set('${variable}', ${expr});`);
  }
  return lines;
}

function request(item) {
  const [rawPath, query] = item.path.split('?');
  const req = {
    method: item.method,
    header: [],
    url: {
      raw: `{{baseUrl}}${item.path}`,
      host: ['{{baseUrl}}'],
      path: rawPath.split('/').filter(Boolean),
      ...(query && { query: query.split('&').map((kv) => { const [key, value] = kv.split('='); return { key, value }; }) }),
    },
    description: item.desc,
    auth: item.as ? { type: 'bearer', bearer: [{ key: 'token', value: `{{${tokenOf[item.as]}}}`, type: 'string' }] } : { type: 'noauth' },
  };
  if (item.method !== 'GET') req.header.push({ key: 'Idempotency-Key', value: '{{$guid}}', description: 'New UUID per user action; reuse it on retry' });
  if (item.body) {
    req.header.push({ key: 'Content-Type', value: 'application/json' });
    req.body = { mode: 'raw', raw: JSON.stringify(item.body, null, 2), options: { raw: { language: 'json' } } };
  }
  if (item.form) req.body = { mode: 'formdata', formdata: item.form };

  const event = [{ listen: 'test', script: { type: 'text/javascript', exec: tests(item) } }];
  if (item.pre) event.unshift({ listen: 'prerequest', script: { type: 'text/javascript', exec: item.pre } });
  return { name: item.name, request: req, event };
}

const collection = {
  info: {
    name: 'I V Solutions API',
    description:
      'I V Solutions backend (/api/v1). See docs/backend_task.md. Folders run in order as one business flow: each run creates its own ' +
      'customer, card, worker, account and bill, so it can be run again on the same database. Needs the demo users (npm run db:seed): ' +
      'set adminPassword / workerPassword / customerPassword to the seed password. File uploads use sample.png from this folder.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'baseUrl', value: 'http://localhost:3000/api/v1' },
    { key: 'adminToken', value: '' },
    { key: 'workerToken', value: '' },
    { key: 'customerToken', value: '' },
    { key: 'tempPassword', value: 'Temp1234pass', description: 'Temporary password given to the users this run creates' },
    { key: 'newPassword', value: 'Flow2026pass', description: 'Password they change it to' },
    { key: 'customerMobile', value: '' },
    { key: 'workerMobile', value: '' },
    { key: 'billAmount', value: '46100' },
    { key: 'payAmount', value: '' },
    ...ID_VARS.map((key) => ({ key, value: PLACEHOLDER_ID })),
  ],
  item: Object.entries(flow).map(([folder, list]) => ({ name: folder, item: list.map(request) })),
};

const environment = {
  name: 'I V Solutions – Local',
  values: [
    { key: 'baseUrl', value: 'http://localhost:3000/api/v1', type: 'default', enabled: true },
    { key: 'adminPassword', value: '', type: 'secret', enabled: true },
    { key: 'workerPassword', value: '', type: 'secret', enabled: true },
    { key: 'customerPassword', value: '', type: 'secret', enabled: true },
  ],
  _postman_variable_scope: 'environment',
};

// A 1×1 PNG for the upload requests.
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'i-v-solutions.postman_collection.json'), `${JSON.stringify(collection, null, 2)}\n`);
fs.writeFileSync(path.join(OUT, 'i-v-solutions.local.postman_environment.json'), `${JSON.stringify(environment, null, 2)}\n`);
fs.writeFileSync(path.join(OUT, SAMPLE), Buffer.from(PNG_1X1, 'base64'));

const all = Object.values(flow).flat();
const endpoints = new Set(all.map((i) => `${i.method} ${i.path.split('?')[0].replace(/\{\{\w+\}\}/g, ':id')}`));
console.log(`${Object.keys(flow).length} folders, ${all.length} requests, ${endpoints.size} distinct endpoints`);
