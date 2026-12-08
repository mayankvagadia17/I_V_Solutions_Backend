// Minimal valid rows for DB-level tests. Each helper takes overrides.
const { db } = require('./db');

let seq = 0;
const nextMobile = () => `9${String(100000000 + ++seq).slice(-9)}`;

const user = (role, over = {}) =>
  db.User.create({ role, name: `${role} ${seq}`, mobile: nextMobile(), passwordHash: 'x'.repeat(60), ...over });

async function customer(over = {}) {
  const u = await user('customer');
  return db.Customer.create({ userId: u.id, ...over });
}

const card = (customerId, over = {}) =>
  db.Card.create({ customerId, name: 'HDFC Millennia', last4: '4821', chargeRateBps: 150, ...over });

const account = (over = {}) => db.Account.create({ name: 'I V Solutions SBI Current', holderName: 'Suresh Mehta', ...over });

const bill = ({ customerId, cardId, createdBy }, over = {}) =>
  db.Bill.create({
    customerId, cardId, createdBy,
    amountPaise: 4523000, chargeRateBps: 150, chargePaise: 67800, totalPaise: 4590800,
    bankDueDate: '2026-12-20', repayDueDate: '2026-12-20',
    ...over,
  });

const proof = ({ billId, workerId, accountId }, over = {}) =>
  db.WorkerProof.create({
    billId, workerId, paidFromAccountId: accountId, amountPaise: 4523000,
    referenceId: `HDFC${++seq}`, paidAt: new Date(), screenshotKey: 'x.png',
    ...over,
  });

const payment = ({ billId, customerId, accountId }, over = {}) =>
  db.CustomerPayment.create({
    billId, customerId, accountId, amountPaise: 4590800, referenceId: `UPI${++seq}`, screenshotKey: 'y.png',
    ...over,
  });

// A full graph: admin, worker, customer + card, account, one bill.
async function graph() {
  const admin = await user('admin');
  const worker = await user('worker');
  const cust = await customer();
  const c = await card(cust.userId);
  const acc = await account();
  const b = await bill({ customerId: cust.userId, cardId: c.id, createdBy: admin.id });
  return { admin, worker, customer: cust, card: c, account: acc, bill: b };
}

module.exports = { user, customer, card, account, bill, proof, payment, graph };
