// Generates docs/postman/*.json from the endpoint list below (one source for the whole collection).
// Usage: npm run postman   — then check the diff. Mark an endpoint `built: true` when it exists.
const fs = require('fs');
const path = require('path');

const OUT = path.resolve(__dirname, '../docs/postman');
const PLACEHOLDER_ID = '00000000-0000-4000-8000-000000000001';
const ID_VARS = ['customerId', 'cardId', 'billId', 'proofId', 'paymentId', 'accountId', 'workerId', 'taskId', 'userId', 'alertId'];
const [CUS, CARD, BILL, PROOF, PAY, ACC, WRK, TASK, USER, ALERT] = ID_VARS.map((v) => `{{${v}}}`);
const IDEM = { key: 'Idempotency-Key', value: '{{$guid}}', description: 'New UUID per user action; reuse it on retry' };

// [name, method, path, description, body?, opts?]  opts: { built, idem, form, signIn, health, test }
const groups = {
  Auth: [
    ['Sign in (Admin)', 'POST', '/auth/sign-in', 'Sign in as admin; saves adminToken.', { mobile: '9876543210', password: '{{adminPassword}}' }, { built: true, signIn: true }],
    ['Sign in (Worker)', 'POST', '/auth/sign-in', 'Sign in as worker; saves workerToken.', { mobile: '9123456780', password: '{{workerPassword}}' }, { built: true, signIn: true }],
    ['Sign in (Customer)', 'POST', '/auth/sign-in', 'Sign in as customer; saves customerToken.', { mobile: '9988776655', password: '{{customerPassword}}' }, { built: true, signIn: true }],
    ['Me', 'GET', '/auth/me', 'Signed-in user profile (last signed-in token). Read-only.', null, { built: true, test: 'me' }],
    ['Change password', 'POST', '/auth/change-password', 'Change own password. Revokes every token: sign in again with the new password.', { currentPassword: '<current-password>', newPassword: '<new-password-8+-with-letter-and-digit>' }, { built: true, idem: true }],
    ['Register push token', 'POST', '/auth/push-token', 'Register this device for FCM push (last signed-in token).', { token: '<fcm-device-token>', platform: 'android' }, { built: true, idem: true }],
  ],
  Admin: [
    ['Home summary', 'GET', '/admin/home', 'Needs action (proofs, payments, bills without a worker, declined), bills per status, pending (owed), given out, received, profit, overdue.', null, { built: true }],
    ['List customers', 'GET', '/admin/customers?search=Ramesh&status=active&sort=-createdAt&page=1&pageSize=20', 'Search (name or mobile start) and list customers with amount owed. sort: name, createdAt, walletBalance (prefix - for descending).', null, { built: true }],
    ['Create customer', 'POST', '/admin/customers', 'Create a customer with a temporary password (must change at first sign-in).', { name: 'Kavita Joshi', mobile: '9812345670', tempPassword: '<temp-password>' }, { built: true, idem: true }],
    ['Customer detail', 'GET', `/admin/customers/${CUS}`, 'Customer with cards, recent bills and wallet balance.', null, { built: true }],
    ['Update customer', 'PATCH', `/admin/customers/${CUS}`, 'Edit name, mobile or status (audited). Deactivating revokes their tokens; nothing is ever deleted.', { name: 'Ramesh K. Patel', status: 'active' }, { built: true, idem: true }],
    ['Add card', 'POST', `/admin/customers/${CUS}/cards`, 'Add a card: name and last 4 digits only. 409 CARD_EXISTS for a duplicate.', { name: 'HDFC Millennia', last4: '4821', chargePercent: 1.5 }, { built: true, idem: true }],
    ['Update card', 'PATCH', `/admin/cards/${CARD}`, 'Change card name, charge % or status (audited). A new % applies to bills created afterwards.', { chargePercent: 1.75 }, { built: true, idem: true }],
    ['Create first bill', 'POST', `/admin/cards/${CARD}/bills`, 'First bill for a card: charge rate copied from the card, repay date = bank due date. Waits for the customer; notifies them.', { amount: 45230.0, bankDueDate: '2026-12-20' }, { built: true, idem: true }],
    ['List bills', 'GET', '/admin/bills?status=with_worker&sort=-createdAt&page=1&pageSize=20', 'Filters: status, customerId, workerId, cardId, month (YYYY-MM of bank due date), unassigned=true. sort: createdAt, bankDueDate, repayDueDate, total.', null, { built: true }],
    ['Bill detail', 'GET', `/admin/bills/${BILL}`, 'Bill with customer, worker, amount still owed, every proof and payment (with screenshot links) and the status history.', null, { built: true }],
    ['Edit bill', 'PATCH', `/admin/bills/${BILL}`, 'Edit amount or due date. Only an amount change after approval sends it back for customer approval (task cancelled); any edit of a declined bill sends it back. 409 INVALID_STATE once proof is sent.', { amount: 46100.0, bankDueDate: '2026-12-22' }, { built: true, idem: true }],
    ['Change worker', 'PATCH', `/admin/bills/${BILL}/worker`, 'Give a with_worker bill to another active worker (or assign one left without a worker). New task starts at to_pay; both workers notified.', { workerId: WRK }, { built: true, idem: true }],
    ['Proofs to review', 'GET', '/admin/proofs?status=submitted&sort=createdAt&page=1&pageSize=20', 'Worker proofs by status (submitted by default), oldest first, with worker, account, bill and a private screenshot link.', null, { built: true }],
    ['Proof screenshot', 'GET', `/admin/proofs/${PROOF}/screenshot`, 'The proof screenshot itself. Private: admins only, never cached.', null, { built: true, test: 'image' }],
    ['Approve proof', 'POST', `/admin/proofs/${PROOF}/approve`, 'Approve proof in one transaction: proof approved, task verified, bill due, wallet up by bill + charge, audit; worker and customer notified. A second tap is 409 INVALID_STATE.', null, { built: true, idem: true }],
    ['Reject proof', 'POST', `/admin/proofs/${PROOF}/reject`, 'Reject proof with a reason: task back to the worker as rejected; they upload a new proof.', { reason: 'Screenshot is cut off, reference ID not visible' }, { built: true, idem: true }],
    ['Payments to review', 'GET', '/admin/payments?status=under_review&sort=createdAt&page=1&pageSize=20', 'Customer payments by status (under_review by default), oldest first, with account, bill and a private screenshot link.', null, { built: true }],
    ['Payment screenshot', 'GET', `/admin/payments/${PAY}/screenshot`, 'The payment screenshot itself. Private: admins only, never cached.', null, { built: true, test: 'image' }],
    ['Approve payment', 'POST', `/admin/payments/${PAY}/approve`, 'Approve payment in one transaction: payment verified, wallet down by the payment, bill paid (once nothing is owed), audit; customer notified. A second tap is 409 INVALID_STATE.', null, { built: true, idem: true }],
    ['Reject payment', 'POST', `/admin/payments/${PAY}/reject`, 'Reject payment with a reason. Final: the bill stays due / overdue and the customer uploads a new payment.', { reason: 'Amount received is ₹45,000.00, expected ₹45,908.00' }, { built: true, idem: true }],
    ['List accounts', 'GET', '/admin/accounts?status=active&sort=name&page=1&pageSize=20', 'Business accounts with manual balance and QR link. sort: name, createdAt.', null, { built: true }],
    ['Account detail', 'GET', `/admin/accounts/${ACC}`, 'Account with its 20 most recent transactions (worker proofs paid from it, customer payments to it).', null, { built: true }],
    ['Create account', 'POST', '/admin/accounts', 'Add a business account (bank / UPI). 409 UPI_TAKEN for a UPI ID already used.', { name: 'I V Solutions SBI Current', holderName: 'Suresh Mehta', upiId: 'ivsolutions@sbi', bankName: 'SBI', accountLast4: '7702', balance: 125000.0 }, { built: true, idem: true }],
    ['Update account', 'PATCH', `/admin/accounts/${ACC}`, 'Update account or set active/inactive. A balance change needs a reason and is audited with before/after.', { balance: 171908.45, reason: 'Bank statement 7 Dec' }, { built: true, idem: true }],
    ['Upload account QR', 'POST', `/admin/accounts/${ACC}/qr`, 'Upload or replace the UPI QR image (JPG/PNG/WEBP checked by content, max 5 MB).', null, { built: true, idem: true, form: [{ key: 'qr', type: 'file', src: [] }] }],
    ['Account QR image', 'GET', `/admin/accounts/${ACC}/qr`, 'The QR image itself. Private: admins only, never cached.', null, { built: true, test: 'image' }],
    ['List workers', 'GET', '/admin/workers?status=active&sort=name&page=1&pageSize=20', 'Workers with open task counts. sort: name, createdAt, openTaskCount.', null, { built: true }],
    ['Create worker', 'POST', '/admin/workers', 'Create a worker with a temporary password (must change at first sign-in).', { name: 'Sunil Yadav', mobile: '9823456781', tempPassword: '<temp-password>' }, { built: true, idem: true }],
    ['Update worker', 'PATCH', `/admin/workers/${WRK}`, 'Edit name, mobile or status (audited). 409 WORKER_HAS_OPEN_TASKS when deactivating a worker with open tasks.', { status: 'inactive' }, { built: true, idem: true }],
    ['Reset user password', 'POST', `/admin/users/${USER}/reset-password`, 'Forgot password: set a temporary password for a worker or customer; revokes their tokens.', { tempPassword: '<temp-password>' }, { built: true, idem: true }],
    ['Worker report', 'GET', `/admin/workers/${WRK}/report?from=2026-11-01&to=2026-11-30`, 'India-time date range (max 366 days): tasks done, amount paid, rejections, average hours to proof, open tasks.', null, { built: true }],
    ['Alerts', 'GET', '/admin/alerts?unread=false&page=1&pageSize=20', 'Own alerts, newest first, with unreadCount. ?unread=true for unread only.', null, { built: true }],
    ['Mark alert read', 'POST', `/admin/alerts/${ALERT}/read`, 'Mark one own alert read (repeat keeps the first read time).', null, { built: true }],
    ['Mark all alerts read', 'POST', '/admin/alerts/read-all', 'Mark every own unread alert read; returns how many.', null, { built: true }],
    ['Audit log', 'GET', '/admin/audit-log?entityType=bill&from=2026-12-01&to=2026-12-31&page=1&pageSize=50', 'Read-only audit trail, newest first. Filters: entityType, entityId, actorId, actorType, action, from/to (India-time dates).', null, { built: true }],
  ],
  Customer: [
    ['Home summary', 'GET', '/customer/home', 'Amount owed, bills to approve, bills in progress, next bill to pay, overdue, unread alerts.', null, { built: true }],
    ['List bills', 'GET', '/customer/bills?status=due&page=1&pageSize=20', 'Own bills. Filters: status, cardId. sort: createdAt, bankDueDate, repayDueDate, total.', null, { built: true }],
    ['Bill detail', 'GET', `/customer/bills/${BILL}`, 'Own bill with card (name, last 4), amount still owed and own payments.', null, { built: true }],
    ['Approve bill', 'POST', `/customer/bills/${BILL}/approve`, 'Approve a waiting bill; the worker with the fewest open tasks is assigned in the same transaction. No active worker: stays with_worker unassigned and the admin is alerted.', null, { built: true, idem: true }],
    ['Decline bill', 'POST', `/customer/bills/${BILL}/decline`, 'Decline a waiting bill with a reason; the admin is alerted.', { reason: 'Amount is wrong, statement shows ₹42,180.00' }, { built: true, idem: true }],
    ["Add this month's bill", 'POST', '/customer/bills', "Add this month's bill for an own active card: amount and bank due date only. Counts as approval and is auto-assigned at once.", { cardId: CARD, amount: 38750.5, bankDueDate: '2027-01-18' }, { built: true, idem: true }],
    ['Pay screen', 'GET', `/customer/bills/${BILL}/pay`, 'Own due / overdue bill: amount still owed (bill + charge), any payment under review, and every active account with its QR link.', null, { built: true }],
    ['Account QR image', 'GET', `/customer/accounts/${ACC}/qr`, 'QR image of an active business account, for the pay screen.', null, { built: true, test: 'image' }],
    ['Upload payment', 'POST', `/customer/bills/${BILL}/payments`, 'Upload payment: screenshot, amount (= amount to pay while part payments are off), account paid to, reference ID (unique). One payment under review per bill.', null, {
      built: true,
      idem: true,
      form: [
        { key: 'screenshot', type: 'file', src: [] },
        { key: 'referenceId', value: '434512876901', type: 'text' },
        { key: 'amount', value: '45908.00', type: 'text' },
        { key: 'accountId', value: ACC, type: 'text' },
      ],
    }],
    ['Wallet', 'GET', '/customer/wallet?page=1&pageSize=20', 'Balance owed and the ledger, newest first: + bill paid for you, − payment received.', null, { built: true }],
    ['Alerts', 'GET', '/customer/alerts?unread=false&page=1&pageSize=20', 'Own alerts, newest first, with unreadCount. ?unread=true for unread only.', null, { built: true }],
    ['Mark alert read', 'POST', `/customer/alerts/${ALERT}/read`, 'Mark one own alert read (repeat keeps the first read time).', null, { built: true }],
    ['Mark all alerts read', 'POST', '/customer/alerts/read-all', 'Mark every own unread alert read; returns how many.', null, { built: true }],
    ['Profile', 'GET', '/customer/profile', 'Name, mobile and cards (name, last 4, charge %, status). Read-only.', null, { built: true }],
  ],
  Worker: [
    ['List tasks', 'GET', '/worker/tasks?status=to_pay&sort=bankDueDate&page=1&pageSize=20', 'Own open tasks (to_pay, proof_sent, rejected), earliest bank due date first. sort: bankDueDate, assignedAt.', null, { built: true }],
    ['Task detail', 'GET', `/worker/tasks/${TASK}`, 'Own task: bill amount, bank due date, card (name, last 4), customer name, last reject reason.', null, { built: true }],
    ['Submit proof', 'POST', `/worker/tasks/${TASK}/proof`, 'Upload card payment proof: screenshot, amount (= bill amount, no charge), paid-from account, reference ID (unique), time paid, note. 400 AMOUNT_MISMATCH, 409 DUPLICATE_REFERENCE.', null, {
      built: true,
      idem: true,
      form: [
        { key: 'screenshot', type: 'file', src: [] },
        { key: 'amount', value: '45230.00', type: 'text' },
        { key: 'paidFromAccountId', value: ACC, type: 'text' },
        { key: 'referenceId', value: 'HDFC2612051234', type: 'text' },
        { key: 'paidAt', value: '2026-12-18T11:30:00+05:30', type: 'text' },
        { key: 'note', value: 'Paid via net banking', type: 'text' },
      ],
    }],
    ['History', 'GET', '/worker/history?from=2026-11-01&to=2026-11-30&page=1&pageSize=20', 'Own approved proofs by review time; from/to are India-time dates (optional).', null, { built: true }],
    ['Alerts', 'GET', '/worker/alerts?unread=false&page=1&pageSize=20', 'Own alerts, newest first, with unreadCount. ?unread=true for unread only.', null, { built: true }],
    ['Mark alert read', 'POST', `/worker/alerts/${ALERT}/read`, 'Mark one own alert read (repeat keeps the first read time).', null, { built: true }],
    ['Mark all alerts read', 'POST', '/worker/alerts/read-all', 'Mark every own unread alert read; returns how many.', null, { built: true }],
    ['Profile', 'GET', '/worker/profile', 'Name, mobile and counts: to pay, proof sent, rejected, open, done. Read-only.', null, { built: true }],
  ],
  Health: [
    ['Health check', 'GET', '/health', 'Liveness: the process is up. No database call.', null, { built: true, health: true }],
    ['Ready check', 'GET', '/ready', 'Readiness: 200 when the database answers, 503 when it does not.', null, { built: true, health: true }],
  ],
};

const roleToken = { Admin: 'adminToken', Customer: 'customerToken', Worker: 'workerToken' };

const TESTS = {
  signIn: [
    "pm.test('status is 200', () => pm.response.to.have.status(200));",
    'const body = pm.response.json();',
    "pm.test('returns token and user', () => {",
    "  pm.expect(body.data).to.have.property('token');",
    "  pm.expect(body.data.user).to.include.keys('id', 'role', 'mustChangePassword');",
    "  pm.expect(body.data.user).to.not.have.property('passwordHash');",
    '});',
    'const { token, user } = body.data || {};',
    'if (token && user) {',
    "  const name = user.role + 'Token'; // adminToken / workerToken / customerToken",
    '  pm.collectionVariables.set(name, token);',
    '  if (pm.environment.name) pm.environment.set(name, token); // keep the env copy in sync so it never shadows',
    "  pm.collectionVariables.set('token', token); // used by Auth folder requests",
    '}',
  ],
  health: [
    "pm.test('status is 200', () => pm.response.to.have.status(200));",
    "pm.test('has a status', () => pm.expect(pm.response.json()).to.have.property('status'));",
  ],
  ok: [
    "pm.test('status is 2xx', () => pm.expect(pm.response.code).to.be.within(200, 299));",
    "pm.test('JSON with data', () => pm.expect(pm.response.json()).to.have.property('data'));",
  ],
  image: [
    "pm.test('status is 200', () => pm.response.to.have.status(200));",
    "pm.test('is an image', () => pm.expect(pm.response.headers.get('Content-Type')).to.match(/^image\\//));",
  ],
  me: [
    "pm.test('status is 200', () => pm.response.to.have.status(200));",
    "pm.test('returns the user without secrets', () => {",
    '  const u = pm.response.json().data;',
    "  pm.expect(u).to.include.keys('id', 'role', 'name', 'mobile');",
    "  pm.expect(u).to.not.have.property('passwordHash');",
    '});',
  ],
};

function request([name, method, p, desc, body, opts = {}]) {
  const [rawPath, query] = p.split('?');
  const req = {
    method,
    header: [],
    url: {
      raw: `{{baseUrl}}${p}`,
      host: ['{{baseUrl}}'],
      path: rawPath.split('/').filter(Boolean),
      ...(query && { query: query.split('&').map((kv) => { const [key, value] = kv.split('='); return { key, value }; }) }),
    },
    description: (opts.built ? '' : '[PLANNED] ') + desc,
  };
  if (opts.idem) req.header.push(IDEM);
  if (body) {
    req.header.push({ key: 'Content-Type', value: 'application/json' });
    req.body = { mode: 'raw', raw: JSON.stringify(body, null, 2), options: { raw: { language: 'json' } } };
  }
  if (opts.form) req.body = { mode: 'formdata', formdata: opts.form };
  if (opts.signIn || opts.health) req.auth = { type: 'noauth' };

  const item = { name, request: req };
  const exec = TESTS[opts.signIn ? 'signIn' : opts.health ? 'health' : opts.test ?? (opts.built ? 'ok' : undefined)];
  if (exec) item.event = [{ listen: 'test', script: { type: 'text/javascript', exec } }];
  return item;
}

const collection = {
  info: {
    name: 'I V Solutions API',
    description:
      'I V Solutions backend (/api/v1). See docs/backend_task.md. ' +
      'Set adminPassword / workerPassword / customerPassword in the environment (the seed password locally), then run a sign-in request first.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] },
  variable: [
    { key: 'baseUrl', value: 'http://localhost:3000/api/v1' },
    { key: 'adminToken', value: '' },
    { key: 'workerToken', value: '' },
    { key: 'customerToken', value: '' },
    { key: 'token', value: '', description: 'Set per folder; the Auth folder uses the last sign-in.' },
    ...ID_VARS.map((key) => ({ key, value: PLACEHOLDER_ID })),
  ],
  item: Object.entries(groups).map(([folder, list]) => ({
    name: folder,
    item: list.map(request),
    ...(roleToken[folder] && {
      event: [{
        listen: 'prerequest',
        script: { type: 'text/javascript', exec: [`pm.variables.set('token', pm.collectionVariables.get('${roleToken[folder]}'));`] },
      }],
    }),
  })),
};

const environment = {
  name: 'I V Solutions – Local',
  values: [
    { key: 'baseUrl', value: 'http://localhost:3000/api/v1', type: 'default', enabled: true },
    { key: 'adminToken', value: '', type: 'secret', enabled: true },
    { key: 'workerToken', value: '', type: 'secret', enabled: true },
    { key: 'customerToken', value: '', type: 'secret', enabled: true },
    { key: 'adminPassword', value: '', type: 'secret', enabled: true },
    { key: 'workerPassword', value: '', type: 'secret', enabled: true },
    { key: 'customerPassword', value: '', type: 'secret', enabled: true },
  ],
  _postman_variable_scope: 'environment',
};

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'i-v-solutions.postman_collection.json'), `${JSON.stringify(collection, null, 2)}\n`);
fs.writeFileSync(path.join(OUT, 'i-v-solutions.local.postman_environment.json'), `${JSON.stringify(environment, null, 2)}\n`);

for (const [g, list] of Object.entries(groups)) {
  const endpoints = new Set(list.map(([, m, p]) => `${m} ${p.split('?')[0]}`));
  const built = new Set(list.filter((r) => r[5]?.built).map(([, m, p]) => `${m} ${p.split('?')[0]}`));
  console.log(`${g}: ${endpoints.size} endpoints, ${built.size} built`);
}
