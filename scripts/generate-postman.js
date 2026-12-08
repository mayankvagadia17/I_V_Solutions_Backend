// Generates docs/postman/*.json from the endpoint list below (one source for the whole collection).
// Usage: npm run postman   — then check the diff. Mark an endpoint `built: true` when it exists.
const fs = require('fs');
const path = require('path');

const OUT = path.resolve(__dirname, '../docs/postman');
const PLACEHOLDER_ID = '00000000-0000-4000-8000-000000000001';
const ID_VARS = ['customerId', 'cardId', 'billId', 'proofId', 'paymentId', 'accountId', 'workerId', 'taskId', 'userId'];
const [CUS, CARD, BILL, PROOF, PAY, ACC, WRK, TASK, USER] = ID_VARS.map((v) => `{{${v}}}`);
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
    ['Home summary', 'GET', '/admin/home', 'Counts per bill status, items to review, total owed.'],
    ['List customers', 'GET', '/admin/customers?search=Ramesh&status=active&page=1&pageSize=20', 'Search and list customers with amount owed.'],
    ['Create customer', 'POST', '/admin/customers', 'Create a customer with a temporary password (must change at first sign-in).', { name: 'Kavita Joshi', mobile: '9812345670', tempPassword: '<temp-password>' }, { built: true, idem: true }],
    ['Customer detail', 'GET', `/admin/customers/${CUS}`, 'Customer with cards, recent bills and wallet balance.'],
    ['Update customer', 'PATCH', `/admin/customers/${CUS}`, 'Edit customer or set active/inactive (audited).', { name: 'Ramesh K. Patel', status: 'active' }],
    ['Add card', 'POST', `/admin/customers/${CUS}/cards`, 'Add a card: name and last 4 digits only.', { name: 'HDFC Millennia', last4: '4821', chargePercent: 1.5 }],
    ['Update card', 'PATCH', `/admin/cards/${CARD}`, 'Change card name, charge % or status (audited).', { chargePercent: 1.75 }],
    ['Create first bill', 'POST', `/admin/cards/${CARD}/bills`, 'Create the first bill for a card; goes to waiting_for_approval.', { amount: 45230.0, bankDueDate: '2026-12-20' }, { idem: true }],
    ['List bills', 'GET', '/admin/bills?status=with_worker&page=1&pageSize=20', 'List bills filtered by status, customer, worker or month.'],
    ['Bill detail', 'GET', `/admin/bills/${BILL}`, 'Bill with task, proofs, payments and history.'],
    ['Edit bill', 'PATCH', `/admin/bills/${BILL}`, 'Edit amount or due date; an amount change after approval sends it back for customer approval.', { amount: 46100.0, bankDueDate: '2026-12-22' }],
    ['Change worker', 'PATCH', `/admin/bills/${BILL}/worker`, 'Reassign a with_worker bill to another worker.', { workerId: WRK }, { idem: true }],
    ['Proofs to review', 'GET', '/admin/proofs?status=submitted&page=1&pageSize=20', 'Worker proofs waiting for review.'],
    ['Approve proof', 'POST', `/admin/proofs/${PROOF}/approve`, 'Approve proof: bill → due, wallet up (one transaction).', null, { idem: true }],
    ['Reject proof', 'POST', `/admin/proofs/${PROOF}/reject`, 'Reject proof with a reason; the worker uploads again.', { reason: 'Screenshot is cut off, reference ID not visible' }, { idem: true }],
    ['Payments to review', 'GET', '/admin/payments?status=under_review&page=1&pageSize=20', 'Customer payments waiting for review.'],
    ['Approve payment', 'POST', `/admin/payments/${PAY}/approve`, 'Approve payment: bill → paid, wallet down (one transaction).', null, { idem: true }],
    ['Reject payment', 'POST', `/admin/payments/${PAY}/reject`, 'Reject payment with a reason.', { reason: 'Amount received is ₹45,000.00, expected ₹45,908.00' }, { idem: true }],
    ['List accounts', 'GET', '/admin/accounts?status=active', 'Business accounts with manual balance and QR.'],
    ['Create account', 'POST', '/admin/accounts', 'Add a business account (bank / UPI).', { name: 'Hishab SBI Current', holderName: 'Suresh Mehta', upiId: 'hishab@sbi', bankName: 'SBI', accountLast4: '7702', balance: 125000.0 }],
    ['Update account', 'PATCH', `/admin/accounts/${ACC}`, 'Update account; the balance is entered manually with a reason (audited).', { balance: 171908.45, reason: 'Bank statement 7 Dec' }],
    ['Upload account QR', 'POST', `/admin/accounts/${ACC}/qr`, 'Upload the UPI QR image (JPG/PNG/WEBP, max 5 MB).', null, { form: [{ key: 'qr', type: 'file', src: [] }] }],
    ['List workers', 'GET', '/admin/workers?status=active&page=1&pageSize=20', 'Workers with open task counts.'],
    ['Create worker', 'POST', '/admin/workers', 'Create a worker with a temporary password (must change at first sign-in).', { name: 'Sunil Yadav', mobile: '9823456781', tempPassword: '<temp-password>' }, { built: true, idem: true }],
    ['Update worker', 'PATCH', `/admin/workers/${WRK}`, 'Edit worker or set active/inactive (audited).', { status: 'inactive' }],
    ['Reset user password', 'POST', `/admin/users/${USER}/reset-password`, 'Forgot password: set a temporary password for a worker or customer; revokes their tokens.', { tempPassword: '<temp-password>' }, { built: true, idem: true }],
    ['Worker report', 'GET', `/admin/workers/${WRK}/report?from=2026-11-01&to=2026-11-30`, 'Tasks done, amount paid, rejections for a date range.'],
    ['Alerts', 'GET', '/admin/alerts?page=1&pageSize=20', 'Admin notifications.'],
    ['Audit log', 'GET', '/admin/audit-log?entityType=bill&page=1&pageSize=50', 'Read-only audit trail.'],
  ],
  Customer: [
    ['Home summary', 'GET', '/customer/home', 'Amount owed, bills to approve, next due bill.'],
    ['List bills', 'GET', '/customer/bills?status=due&page=1&pageSize=20', 'Own bills by status.'],
    ['Bill detail', 'GET', `/customer/bills/${BILL}`, 'Own bill with card (name, last 4) and payments.'],
    ['Approve bill', 'POST', `/customer/bills/${BILL}/approve`, 'Approve a waiting bill; a worker is auto-assigned.', null, { idem: true }],
    ['Decline bill', 'POST', `/customer/bills/${BILL}/decline`, 'Decline a waiting bill with a reason.', { reason: 'Amount is wrong, statement shows ₹42,180.00' }, { idem: true }],
    ["Add this month's bill", 'POST', '/customer/bills', "Add this month's bill: amount and bank due date only. Counts as approval.", { cardId: CARD, amount: 38750.5, bankDueDate: '2027-01-18' }, { idem: true }],
    ['Pay screen', 'GET', `/customer/bills/${BILL}/pay`, 'Amount to pay (bill + charge) and accounts with QR.'],
    ['Upload payment', 'POST', `/customer/bills/${BILL}/payments`, 'Upload payment screenshot with UPI reference ID.', null, {
      idem: true,
      form: [
        { key: 'screenshot', type: 'file', src: [] },
        { key: 'referenceId', value: '434512876901', type: 'text' },
        { key: 'amount', value: '45908.00', type: 'text' },
        { key: 'accountId', value: ACC, type: 'text' },
      ],
    }],
    ['Wallet', 'GET', '/customer/wallet?page=1&pageSize=20', 'Balance owed and wallet entries.'],
    ['Alerts', 'GET', '/customer/alerts?page=1&pageSize=20', 'Own notifications.'],
    ['Profile', 'GET', '/customer/profile', 'Name, mobile and cards (name, last 4, charge %).'],
  ],
  Worker: [
    ['List tasks', 'GET', '/worker/tasks?status=to_pay&page=1&pageSize=20', 'Own open tasks (to_pay, rejected).'],
    ['Task detail', 'GET', `/worker/tasks/${TASK}`, 'Bill amount, bank due date, card (name, last 4), last reject reason.'],
    ['Submit proof', 'POST', `/worker/tasks/${TASK}/proof`, 'Upload card payment proof: screenshot, amount, paid-from account, reference ID, time paid, note.', null, {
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
    ['History', 'GET', '/worker/history?from=2026-11-01&to=2026-11-30&page=1&pageSize=20', 'Finished tasks.'],
    ['Alerts', 'GET', '/worker/alerts?page=1&pageSize=20', 'Own notifications.'],
    ['Profile', 'GET', '/worker/profile', 'Name, mobile and task counts.'],
  ],
  Health: [['Health check', 'GET', '/health', 'Status, uptime and DB check.', null, { built: true, health: true }]],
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
    "pm.test('has status, uptime and db', () => {",
    '  const b = pm.response.json();',
    "  pm.expect(b).to.include.keys('status', 'uptime', 'db');",
    "  pm.expect(b.uptime).to.be.a('number');",
    '});',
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
  const exec = TESTS[opts.signIn ? 'signIn' : opts.health ? 'health' : opts.test];
  if (exec) item.event = [{ listen: 'test', script: { type: 'text/javascript', exec } }];
  return item;
}

const collection = {
  info: {
    name: 'Hishab Book API',
    description:
      'Hishab Book backend (/api/v1). See docs/backend_task.md. Requests marked [PLANNED] are not built yet. ' +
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
  name: 'Hishab Book – Local',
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
fs.writeFileSync(path.join(OUT, 'hishab-book.postman_collection.json'), `${JSON.stringify(collection, null, 2)}\n`);
fs.writeFileSync(path.join(OUT, 'hishab-book.local.postman_environment.json'), `${JSON.stringify(environment, null, 2)}\n`);

for (const [g, list] of Object.entries(groups)) {
  const endpoints = new Set(list.map(([, m, p]) => `${m} ${p.split('?')[0]}`));
  const built = new Set(list.filter((r) => r[5]?.built).map(([, m, p]) => `${m} ${p.split('?')[0]}`));
  console.log(`${g}: ${endpoints.size} endpoints, ${built.size} built`);
}
