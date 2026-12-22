const fs = require('fs');
const { db, resetDb } = require('../helpers/db');
const { makeUser, bearer, api, newKey, auditRows } = require('../helpers/api');
const fx = require('../helpers/fixtures');
const { uploadDir } = require('../../src/config/storage');
const storage = require('../../src/services/storage');
const wallet = require('../../src/services/wallet');
const payments = require('../../src/services/billCycle/payments');
const { findWalletMismatches } = require('../../scripts/reconcile-wallet');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const filesOnDisk = () => (fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir).filter((f) => f !== '.gitkeep') : []);

let admin, worker, customer, card, account, bill;

// A bill whose card payment was approved: due, and the wallet owes bill + charge (₹45,908.00).
async function dueBill(over = {}) {
  const b = await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id }, { status: 'due', workerId: worker.id, taskStatus: 'verified', ...over });
  const proof = await fx.proof({ billId: b.id, workerId: worker.id, accountId: account.id }, { status: 'approved', reviewedBy: admin.id, reviewedAt: new Date() });
  await db.sequelize.transaction((transaction) =>
    wallet.record({ customerId: customer.id, billId: b.id, type: 'bill_paid', amountPaise: -b.totalPaise, workerProofId: proof.id }, transaction));
  return b;
}

beforeEach(async () => {
  await resetDb();
  payments.settings.partPayments = false;
  admin = await makeUser('admin');
  worker = await makeUser('worker');
  customer = await makeUser('customer', { name: 'Ramesh Patel' });
  card = await fx.card(customer.id);
  account = await fx.account();
  bill = await dueBill();
});

const call = (method, path, body, { as = admin, key = newKey() } = {}) => {
  const req = api()[method](`/api/v1${path}`).set(bearer(as));
  if (key) req.set('Idempotency-Key', key);
  return body === undefined ? req : req.send(body);
};
const pay = (billId = bill.id, over = {}, { as = customer, key = newKey(), file = PNG } = {}) => {
  const req = api().post(`/api/v1/customer/bills/${billId}/payments`).set(bearer(as));
  if (key) req.set('Idempotency-Key', key);
  const fields = { amount: '45908.00', accountId: account.id, referenceId: ' 434512876901 ', ...over };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) req.field(k, v);
  return file ? req.attach('screenshot', file, { filename: 'pay.png', contentType: 'image/png' }) : req;
};
const notes = (userId) => db.Notification.findAll({ where: { userId }, order: [['createdAt', 'ASC']] });
const balance = async () => (await db.Customer.findByPk(customer.id)).walletBalancePaise;
const accountBalance = async (a) => Number((await db.Account.findByPk(a.id)).balancePaise);

describe('GET /customer/bills/:id/pay', () => {
  it('shows the amount to pay (bill + charge) and every active account, with a QR link when it has one', async () => {
    const { key } = await storage.save(PNG, 'png');
    await account.update({ qrKey: key, upiId: 'ivsolutions@sbi' });
    await fx.account({ name: 'Zeta Closed', status: 'inactive' });
    const plain = await fx.account({ name: 'B Bank' });

    const res = await call('get', `/customer/bills/${bill.id}/pay`, undefined, { as: customer });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ amountToPayPaise: 4590800, amountToPay: '₹45,908.00', partPaymentsEnabled: false, pendingPayment: null, bill: { id: bill.id, status: 'due' } });
    expect(res.body.data.accounts).toEqual([
      expect.objectContaining({ id: plain.id, qrUrl: null }),
      expect.objectContaining({ id: account.id, upiId: 'ivsolutions@sbi', qrUrl: `/api/v1/customer/accounts/${account.id}/qr` }),
    ]);
    expect(res.body.data.accounts[0]).not.toHaveProperty('balancePaise');

    const qr = await call('get', `/customer/accounts/${account.id}/qr`, undefined, { as: customer });
    expect(qr.status).toBe(200);
    expect(qr.headers['content-type']).toBe('image/png');
    expect(qr.headers['cache-control']).toBe('private, no-store');
    expect((await call('get', `/customer/accounts/${plain.id}/qr`, undefined, { as: customer })).status).toBe(404);
    await account.update({ status: 'inactive' });
    expect((await call('get', `/customer/accounts/${account.id}/qr`, undefined, { as: customer })).status).toBe(404);
  });

  it("refuses a bill not due, another customer's bill, and other roles", async () => {
    const waiting = await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id });
    expect((await call('get', `/customer/bills/${waiting.id}/pay`, undefined, { as: customer })).body.error.code).toBe('INVALID_STATE');
    expect((await call('get', `/customer/bills/${bill.id}/pay`, undefined, { as: await makeUser('customer') })).status).toBe(404);
    expect((await call('get', `/customer/bills/${bill.id}/pay`, undefined, { as: worker })).status).toBe(403);
  });
});

describe('POST /customer/bills/:id/payments', () => {
  it('saves the payment under review and alerts the admins; the pay screen shows it pending', async () => {
    const res = await pay();
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ billId: bill.id, customerId: customer.id, accountId: account.id, amountPaise: 4590800, referenceId: '434512876901', status: 'under_review' });
    expect(res.body.data).not.toHaveProperty('screenshotKey');
    expect(await auditRows({ action: 'payment.submitted' })).toHaveLength(1);
    expect(await notes(admin.id)).toEqual([expect.objectContaining({ type: 'payment.submitted', title: 'Payment to review', body: 'HDFC Millennia ••4821: ₹45,908.00' })]);
    expect((await call('get', `/customer/bills/${bill.id}/pay`, undefined, { as: customer })).body.data.pendingPayment).toMatchObject({ id: res.body.data.id });
    expect(await balance()).toBe(-4590800); // nothing changes until the admin approves
  });

  it('with part payments off, the amount must be at least bill + charge; no file is left behind', async () => {
    const before = filesOnDisk().length;
    for (const amount of ['45230.00', '45907.99', '1.00']) {
      const res = await pay(bill.id, { amount });
      expect(res.body.error.code).toBe('AMOUNT_MISMATCH');
    }
    expect(filesOnDisk().length).toBe(before);
  });

  it('allows one payment under review per bill, refuses a used reference ID, an inactive account and bad input', async () => {
    await pay();
    expect((await pay(bill.id, { referenceId: 'UPI0002' })).body.error.code).toBe('INVALID_STATE');

    const other = await dueBill();
    expect((await pay(other.id)).body.error.code).toBe('DUPLICATE_REFERENCE');
    await account.update({ status: 'inactive' });
    expect((await pay(other.id, { referenceId: 'UPI0003' })).body.error.code).toBe('INVALID_STATE');
    expect((await pay(other.id, { referenceId: 'UPI0004', accountId: '00000000-0000-4000-8000-000000000999' })).status).toBe(404);
    for (const over of [{ referenceId: 'x' }, { amount: '0' }, { accountId: undefined }, { extra: '1' }]) expect((await pay(other.id, over)).status).toBe(400);
    expect((await pay(other.id, {}, { file: null })).body.error.code).toBe('FILE_REQUIRED');
  });

  it("refuses a bill not due, another customer's bill, other roles and a missing key; replays a repeat", async () => {
    const withWorker = await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id }, { status: 'with_worker' });
    expect((await pay(withWorker.id)).body.error.code).toBe('INVALID_STATE');
    expect((await pay(bill.id, {}, { as: await makeUser('customer') })).status).toBe(404);
    expect((await pay(bill.id, {}, { as: worker })).status).toBe(403);
    expect((await pay(bill.id, {}, { key: null })).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const key = newKey();
    const a = await pay(bill.id, {}, { key });
    const count = filesOnDisk().length;
    const b = await pay(bill.id, {}, { key });
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);
    expect(filesOnDisk().length).toBe(count);
  });
});

describe('admin payment review', () => {
  const uploaded = async () => (await pay()).body.data;

  it('lists payments under review (oldest first) with a private screenshot link', async () => {
    const p = await uploaded();
    const res = await call('get', '/admin/payments');
    expect(res.body).toMatchObject({ total: 1 });
    expect(res.body.data[0]).toMatchObject({
      id: p.id, account: { id: account.id }, bill: { totalPaise: 4590800, status: 'due', card: { last4: '4821' }, customer: { name: 'Ramesh Patel', walletBalancePaise: -4590800, walletBalance: '-₹45,908.00' } },
      screenshotUrl: `/api/v1/admin/payments/${p.id}/screenshot`,
    });
    expect((await call('get', '/admin/payments?status=verified')).body.total).toBe(0);
    expect((await call('get', '/admin/payments?status=paid')).status).toBe(400);

    const img = await call('get', `/admin/payments/${p.id}/screenshot`);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['cache-control']).toBe('private, no-store');
    expect((await call('get', `/admin/payments/${p.id}/screenshot`, undefined, { as: customer })).status).toBe(403);
    expect((await call('get', '/admin/payments/00000000-0000-4000-8000-000000000999/screenshot')).status).toBe(404);
  });

  it('approve: payment verified, wallet down by the payment, bill paid, history, audit, customer notified', async () => {
    const p = await uploaded();
    const res = await call('post', `/admin/payments/${p.id}/approve`);
    expect(res.status).toBe(200);
    expect(res.body.data.payment).toMatchObject({ status: 'verified' });
    expect(res.body.data.bill).toMatchObject({ status: 'paid' });
    expect(await accountBalance(account)).toBe(4590800); // the customer paid into this account

    expect(await balance()).toBe(0);
    expect(await db.WalletEntry.findOne({ where: { customerPaymentId: p.id } })).toMatchObject({ type: 'payment_received', amountPaise: 4590800, balanceAfterPaise: 0 });
    expect(await findWalletMismatches(db.sequelize)).toEqual([]);
    expect((await db.Bill.findByPk(bill.id)).paidAt).toBeTruthy();
    expect(await db.BillStatusHistory.findAll({ where: { billId: bill.id } })).toEqual([expect.objectContaining({ fromStatus: 'due', toStatus: 'paid', actorType: 'admin' })]);
    expect(await auditRows({ action: 'payment.approved' })).toEqual([expect.objectContaining({ after: expect.objectContaining({ billStatus: 'paid', walletAmountPaise: 4590800, walletBalanceAfterPaise: 0 }) })]);
    expect(await notes(customer.id)).toEqual([expect.objectContaining({ type: 'payment.approved', title: 'Payment verified' })]);

    // The ledger on the wallet screen.
    const w = await call('get', '/customer/wallet', undefined, { as: customer });
    expect(w.body).toMatchObject({ total: 2, walletBalancePaise: 0, walletBalance: '₹0.00' });
    expect(w.body.data.map((e) => [e.type, e.amountPaise, e.balanceAfterPaise])).toEqual([['payment_received', 4590800, 0], ['bill_paid', -4590800, -4590800]]);
    expect(w.body.data[0].card).toEqual({ name: 'HDFC Millennia', last4: '4821' });
  });

  it('an overdue bill becomes paid too', async () => {
    await bill.update({ status: 'overdue' });
    const p = await uploaded();
    expect((await call('post', `/admin/payments/${p.id}/approve`)).body.data.bill.status).toBe('paid');
  });

  it('a double tap is 409 with one wallet entry; the same key replays', async () => {
    const p = await uploaded();
    const key = newKey();
    const a = await call('post', `/admin/payments/${p.id}/approve`, undefined, { key });
    const b = await call('post', `/admin/payments/${p.id}/approve`, undefined, { key });
    expect(b.body).toEqual(a.body);
    expect((await call('post', `/admin/payments/${p.id}/approve`)).body.error.code).toBe('INVALID_STATE');
    expect(await db.WalletEntry.count({ where: { type: 'payment_received' } })).toBe(1);
  });

  it('reject keeps the bill due and the wallet unchanged; the customer uploads again', async () => {
    const p = await uploaded();
    const reason = 'Amount received is ₹45,000.00, expected ₹45,908.00';
    const res = await call('post', `/admin/payments/${p.id}/reject`, { reason });
    expect(res.body.data.payment).toMatchObject({ status: 'rejected', rejectReason: reason });
    expect(res.body.data.bill.status).toBe('due');
    expect(await balance()).toBe(-4590800);
    expect(await accountBalance(account)).toBe(0);
    expect(await notes(customer.id)).toEqual([expect.objectContaining({ type: 'payment.rejected', title: 'Payment rejected', body: reason })]);

    expect((await pay(bill.id, { referenceId: 'UPI9999' })).status).toBe(201);
  });

  it('review is admin only, needs a key and a reason to reject; unknown is 404', async () => {
    const p = await uploaded();
    expect((await call('post', `/admin/payments/${p.id}/approve`, undefined, { as: customer })).status).toBe(403);
    expect((await call('post', `/admin/payments/${p.id}/reject`, { reason: 'Nope nope' }, { as: worker })).status).toBe(403);
    expect((await call('post', `/admin/payments/${p.id}/reject`, {})).status).toBe(400);
    expect((await call('post', `/admin/payments/${p.id}/approve`, { x: 1 })).status).toBe(400);
    expect((await call('post', `/admin/payments/${p.id}/approve`, undefined, { key: null })).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await call('post', '/admin/payments/00000000-0000-4000-8000-000000000999/approve')).status).toBe(404);

    const key = newKey();
    const a = await call('post', `/admin/payments/${p.id}/reject`, { reason: 'Blurry image' }, { key });
    const b = await call('post', `/admin/payments/${p.id}/reject`, { reason: 'Blurry image' }, { key });
    expect(b.body).toEqual(a.body);
    expect(await auditRows({ action: 'payment.rejected' })).toHaveLength(1);
  });
});

describe('worker payment review (same as the admin)', () => {
  const uploaded = async () => (await pay()).body.data;

  it('lists payments under review with a worker screenshot link', async () => {
    const p = await uploaded();
    const res = await call('get', '/worker/payments', undefined, { as: worker, key: null });
    expect(res.body).toMatchObject({ total: 1 });
    expect(res.body.data[0]).toMatchObject({ id: p.id, bill: { customer: { name: 'Ramesh Patel' } }, screenshotUrl: `/api/v1/worker/payments/${p.id}/screenshot` });
    const img = await call('get', `/worker/payments/${p.id}/screenshot`, undefined, { as: worker, key: null });
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['cache-control']).toBe('private, no-store');
    expect((await call('get', '/worker/payments', undefined, { as: customer, key: null })).status).toBe(403);
  });

  it('approve moves the wallet and account, records the worker; a later review is INVALID_STATE', async () => {
    const p = await uploaded();
    const res = await call('post', `/worker/payments/${p.id}/approve`, undefined, { as: worker });
    expect(res.status).toBe(200);
    expect(res.body.data.payment).toMatchObject({ status: 'verified', screenshotUrl: `/api/v1/worker/payments/${p.id}/screenshot` });
    expect(res.body.data.bill.status).toBe('paid');
    expect(await balance()).toBe(0);
    expect(await accountBalance(account)).toBe(4590800);
    expect((await db.CustomerPayment.findByPk(p.id)).reviewedBy).toBe(worker.id);
    expect(await auditRows({ action: 'payment.approved' })).toEqual([expect.objectContaining({ actorType: 'worker', actorId: worker.id })]);
    expect(await notes(customer.id)).toEqual([expect.objectContaining({ type: 'payment.approved' })]);
    // First reviewer wins.
    expect((await call('post', `/admin/payments/${p.id}/reject`, { reason: 'Blurry image' })).body.error.code).toBe('INVALID_STATE');
  });

  it('reject needs a reason and a key; keeps the bill due', async () => {
    const p = await uploaded();
    expect((await call('post', `/worker/payments/${p.id}/reject`, {}, { as: worker })).status).toBe(400);
    expect((await call('post', `/worker/payments/${p.id}/approve`, undefined, { as: worker, key: null })).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const res = await call('post', `/worker/payments/${p.id}/reject`, { reason: 'Blurry image' }, { as: worker });
    expect(res.body.data.payment).toMatchObject({ status: 'rejected', rejectReason: 'Blurry image' });
    expect(res.body.data.bill.status).toBe('due');
    expect(await balance()).toBe(-4590800);
    expect((await call('post', `/worker/payments/${p.id}/approve`, undefined, { as: worker })).body.error.code).toBe('INVALID_STATE');
  });
});

describe('customer wallet for staff (admin, worker)', () => {
  it('shows any customer ledger and balance read-only, with a CSV; unknown customer is 404', async () => {
    for (const as of [admin, worker]) {
      const role = as === admin ? 'admin' : 'worker';
      const res = await call('get', `/${role}/customers/${customer.id}/wallet`, undefined, { as, key: null });
      expect(res.body).toMatchObject({ total: 1, walletBalancePaise: -4590800, walletBalance: '-₹45,908.00' });
      expect(res.body.data[0]).toMatchObject({ type: 'bill_paid', amountPaise: -4590800, card: { last4: '4821' } });

      const csv = await call('get', `/${role}/customers/${customer.id}/wallet/export?period=month`, undefined, { as, key: null });
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      const lines = csv.text.replace(/^\uFEFF/, '').trim().split('\r\n');
      expect(lines[0]).toBe('Date,Type,Card,Bill (Rs),Payment (Rs),Balance after (Rs)');
      expect(lines[1]).toMatch(/,Card bill paid,HDFC Millennia 4821,45908.00,,-45908.00$/);

      expect((await call('get', `/${role}/customers/00000000-0000-4000-8000-000000000999/wallet`, undefined, { as, key: null })).status).toBe(404);
      expect((await call('get', `/${role}/customers/${customer.id}/wallet/export?period=year`, undefined, { as, key: null })).status).toBe(400);
    }
    expect((await call('get', `/worker/customers/${customer.id}/wallet`, undefined, { as: customer, key: null })).status).toBe(403);
  });
});

describe('part payments (PART_PAYMENTS_ENABLED=true)', () => {
  it('accepts up to what is still owed and marks the bill paid only when nothing is left', async () => {
    payments.settings.partPayments = true;
    const first = await pay(bill.id, { amount: '20000.00', referenceId: 'PART0001' });
    expect(first.status).toBe(201);
    expect((await call('post', `/admin/payments/${first.body.data.id}/approve`)).body.data.bill.status).toBe('due');
    expect(await balance()).toBe(-2590800);

    const screen = await call('get', `/customer/bills/${bill.id}/pay`, undefined, { as: customer });
    expect(screen.body.data).toMatchObject({ amountToPayPaise: 2590800, partPaymentsEnabled: true });

    const rest = await pay(bill.id, { amount: '25908.00', referenceId: 'PART0003' });
    expect((await call('post', `/admin/payments/${rest.body.data.id}/approve`)).body.data.bill.status).toBe('paid');
    expect(await balance()).toBe(0);
    expect(await findWalletMismatches(db.sequelize)).toEqual([]);
  });
});

describe('GET /customer/wallet', () => {
  it('pages own entries only and is customer only', async () => {
    const other = await makeUser('customer');
    expect((await call('get', '/customer/wallet?pageSize=1', undefined, { as: customer })).body).toMatchObject({ total: 1, pageSize: 1, walletBalancePaise: -4590800 });
    expect((await call('get', '/customer/wallet', undefined, { as: other })).body).toMatchObject({ total: 0, walletBalancePaise: 0 });
    expect((await call('get', '/customer/wallet?sort=amount', undefined, { as: customer })).status).toBe(400);
    expect((await call('get', '/customer/wallet', undefined, { as: admin })).status).toBe(403);
  });
});

describe('wallet credit (signed wallet: − owes, + credit)', () => {
  const approvePayment = async (res) => {
    expect(res.status).toBe(201);
    expect((await call('post', `/admin/payments/${res.body.data.id}/approve`)).status).toBe(200);
  };

  it('an overpayment becomes credit and pays the next bill first; paying the rest brings the wallet to 0', async () => {
    await approvePayment(await pay(bill.id, { amount: '47908.00' })); // ₹2,000 more than owed
    expect(await balance()).toBe(200000);
    expect((await db.Bill.findByPk(bill.id)).status).toBe('paid');

    // The next bill's card payment is approved: wallet −₹43,908, and only that is asked for.
    const next = await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id }, { status: 'proof_to_review', workerId: worker.id, taskStatus: 'proof_sent' });
    const proof = await fx.proof({ billId: next.id, workerId: worker.id, accountId: account.id });
    expect((await call('post', `/admin/proofs/${proof.id}/approve`)).status).toBe(200);
    expect(await balance()).toBe(200000 - 4590800);
    const screen = (await call('get', `/customer/bills/${next.id}/pay`, undefined, { as: customer })).body.data;
    expect(screen).toMatchObject({ amountToPayPaise: 4390800, bill: { creditAppliedPaise: 200000 } });
    expect((await notes(customer.id)).at(-1).title).toBe('Your card bill is paid. Please pay ₹43,908.00');

    await approvePayment(await pay(next.id, { amount: '43908.00', referenceId: 'REST0001' }));
    expect(await balance()).toBe(0);
    expect((await db.Bill.findByPk(next.id)).status).toBe('paid');
    expect(await findWalletMismatches(db.sequelize)).toEqual([]);
  });

  it('an overpayment pays off another open bill; credit covering a whole bill pays it at proof approval', async () => {
    const other = await dueBill();
    expect(await balance()).toBe(-2 * 4590800);
    await approvePayment(await pay(bill.id, { amount: '91816.00' }));
    expect(await balance()).toBe(0);
    expect((await db.Bill.findByPk(other.id))).toMatchObject({ status: 'paid', creditAppliedPaise: 4590800 });

    expect((await pay(other.id, { amount: '1.00', referenceId: 'LATE0001' })).body.error.code).toBe('INVALID_STATE'); // a paid bill takes no payment
    const extra = await dueBill();
    await approvePayment(await pay(extra.id, { amount: '137724.00', referenceId: 'BIG00001' })); // ₹91,816 credit left
    expect(await balance()).toBe(9181600);

    const covered = await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id }, { status: 'proof_to_review', workerId: worker.id, taskStatus: 'proof_sent' });
    const proof = await fx.proof({ billId: covered.id, workerId: worker.id, accountId: account.id });
    expect((await call('post', `/admin/proofs/${proof.id}/approve`)).body.data.bill.status).toBe('paid');
    expect(await balance()).toBe(4590800);
    expect((await notes(customer.id)).at(-1).type).toBe('bill.paid_from_credit');
    expect(await findWalletMismatches(db.sequelize)).toEqual([]);
  });
});
