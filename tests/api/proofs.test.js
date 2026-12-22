const fs = require('fs');
const { db, resetDb } = require('../helpers/db');
const { makeUser, bearer, api, newKey, auditRows } = require('../helpers/api');
const fx = require('../helpers/fixtures');
const { uploadDir } = require('../../src/config/storage');
const { findWalletMismatches } = require('../../scripts/reconcile-wallet');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const filesOnDisk = () => (fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir).filter((f) => f !== '.gitkeep') : []);

let admin, worker, customer, card, account, bill;
beforeEach(async () => {
  await resetDb();
  admin = await makeUser('admin');
  worker = await makeUser('worker', { name: 'Sunil Yadav' });
  customer = await makeUser('customer', { name: 'Ramesh Patel' });
  card = await fx.card(customer.id);
  account = await fx.account();
  // ₹45,230.00 + ₹678.00 charge = ₹45,908.00, assigned to the worker.
  bill = await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id }, { status: 'with_worker', workerId: worker.id, taskStatus: 'to_pay', assignedAt: new Date() });
});

const call = (method, path, body, { as = admin, key = newKey() } = {}) => {
  const req = api()[method](`/api/v1${path}`).set(bearer(as));
  if (key) req.set('Idempotency-Key', key);
  return body === undefined ? req : req.send(body);
};
const fields = (over = {}) => ({ amount: '45230.00', paidFromAccountId: account.id, referenceId: ' hdfc2612051234 ', paidAt: '2026-12-08T11:30:00+05:30', note: 'Paid via net banking', ...over });
const submit = (billId = bill.id, over = {}, { as = worker, key = newKey(), file = PNG } = {}) => {
  const req = api().post(`/api/v1/worker/tasks/${billId}/proof`).set(bearer(as));
  if (key) req.set('Idempotency-Key', key);
  for (const [k, v] of Object.entries(fields(over))) if (v !== undefined) req.field(k, v);
  return file ? req.attach('screenshot', file, { filename: 'proof.png', contentType: 'image/png' }) : req;
};
const notes = (userId) => db.Notification.findAll({ where: { userId }, order: [['createdAt', 'ASC']] });

describe('GET /worker/accounts', () => {
  it('lists active accounts to pay from, with balance but no QR; workers only', async () => {
    await fx.account({ name: 'Old', status: 'inactive' });
    const res = await call('get', '/worker/accounts', undefined, { as: worker });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ id: account.id, name: account.name, bankName: account.bankName ?? null, accountLast4: account.accountLast4 ?? null, upiId: account.upiId ?? null, balancePaise: 0, balance: '₹0.00' }]);
    expect((await call('get', '/worker/accounts', undefined, { as: customer })).status).toBe(403);
  });
});

describe('worker tasks', () => {
  it('lists own open tasks by bank due date, with card and customer name but no charge', async () => {
    const other = await makeUser('worker');
    await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id }, { status: 'with_worker', workerId: other.id, taskStatus: 'to_pay' });
    const later = await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id }, { status: 'with_worker', workerId: worker.id, taskStatus: 'rejected', bankDueDate: '2026-12-28', repayDueDate: '2026-12-28' });
    await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id }, { status: 'due', workerId: worker.id, taskStatus: 'verified' });

    const res = await call('get', '/worker/tasks', undefined, { as: worker });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 20, total: 2 });
    expect(res.body.data.map((t) => t.id)).toEqual([bill.id, later.id]);
    expect(res.body.data[0]).toMatchObject({
      taskStatus: 'to_pay', billStatus: 'with_worker', amountPaise: 4523000, amount: '₹45,230.00', bankDueDate: '2026-12-20',
      card: { name: 'HDFC Millennia', last4: '4821' }, customer: { name: 'Ramesh Patel' }, lastRejectReason: null,
    });
    expect(res.body.data[0]).not.toHaveProperty('chargePaise');

    expect((await call('get', '/worker/tasks?status=rejected', undefined, { as: worker })).body.data.map((t) => t.id)).toEqual([later.id]);
    expect((await call('get', '/worker/tasks?status=verified', undefined, { as: worker })).status).toBe(400);
    expect((await call('get', '/worker/tasks?sort=amount', undefined, { as: worker })).status).toBe(400);
  });

  it("shows an own task; another worker's task is 404; other roles 403", async () => {
    expect((await call('get', `/worker/tasks/${bill.id}`, undefined, { as: worker })).body.data).toMatchObject({ id: bill.id, taskStatus: 'to_pay' });
    expect((await call('get', `/worker/tasks/${bill.id}`, undefined, { as: await makeUser('worker') })).status).toBe(404);
    expect((await call('get', `/worker/tasks/${bill.id}`, undefined, { as: customer })).status).toBe(403);
    expect((await call('get', '/worker/tasks', undefined, { as: admin })).status).toBe(403);
  });
});

describe('POST /worker/tasks/:id/proof', () => {
  it('saves the proof (reference ID trimmed + uppercased), moves bill and task, alerts the admins', async () => {
    const before = filesOnDisk().length;
    const res = await submit();
    expect(res.status).toBe(201);
    expect(res.body.data.proof).toMatchObject({
      billId: bill.id, workerId: worker.id, paidFromAccountId: account.id, amountPaise: 4523000,
      referenceId: 'HDFC2612051234', note: 'Paid via net banking', status: 'submitted',
    });
    expect(res.body.data.proof).not.toHaveProperty('screenshotKey');
    expect(res.body.data.task).toMatchObject({ id: bill.id, taskStatus: 'proof_sent', billStatus: 'proof_to_review', customer: { name: 'Ramesh Patel' } });
    expect(filesOnDisk().length).toBe(before + 1);

    expect(await db.BillStatusHistory.findAll({ where: { billId: bill.id } })).toEqual([expect.objectContaining({ fromStatus: 'with_worker', toStatus: 'proof_to_review', actorType: 'worker' })]);
    expect(await auditRows({ action: 'proof.submitted' })).toHaveLength(1);
    expect(await notes(admin.id)).toEqual([expect.objectContaining({ type: 'proof.submitted', title: 'Proof to review', body: 'HDFC Millennia ••4821: ₹45,230.00' })]);
  });

  it('refuses an amount other than the bill amount (no charge) and leaves no file behind', async () => {
    const before = filesOnDisk().length;
    const res = await submit(bill.id, { amount: '45908.00' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('AMOUNT_MISMATCH');
    expect(filesOnDisk().length).toBe(before);
    expect(await db.WorkerProof.count()).toBe(0);
  });

  it('refuses a reference ID already used (any case) with 409 DUPLICATE_REFERENCE', async () => {
    const other = await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id }, { status: 'with_worker', workerId: worker.id, taskStatus: 'to_pay' });
    expect((await submit(other.id, { referenceId: 'HDFC2612051234' })).status).toBe(201);
    const res = await submit();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_REFERENCE');
    expect((await db.Bill.findByPk(bill.id)).taskStatus).toBe('to_pay');
  });

  it('refuses a task not open for proof, an inactive or unknown account, and bad fields', async () => {
    await submit();
    expect((await submit(bill.id, { referenceId: 'NEXT0001' })).body.error.code).toBe('INVALID_STATE'); // already proof_sent

    const b2 = await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id }, { status: 'with_worker', workerId: worker.id, taskStatus: 'to_pay' });
    await account.update({ status: 'inactive' });
    expect((await submit(b2.id, { referenceId: 'NEXT0002' })).body.error.code).toBe('INVALID_STATE');
    expect((await submit(b2.id, { referenceId: 'NEXT0003', paidFromAccountId: '00000000-0000-4000-8000-000000000999' })).status).toBe(404);

    for (const over of [{ paidAt: '2099-01-01T00:00:00Z' }, { referenceId: 'ab' }, { referenceId: 'HDFC 1234' }, { amount: '0' }, { paidFromAccountId: undefined }, { extra: 'x' }]) {
      const res = await submit(b2.id, over);
      expect([over, res.status]).toEqual([over, 400]);
    }
    expect((await submit(b2.id, {}, { file: null })).body.error.code).toBe('FILE_REQUIRED');
    expect((await submit(b2.id, {}, { file: Buffer.from('not an image') })).body.error.code).toBe('INVALID_FILE_TYPE');
  });

  it("refuses another worker's task (404), other roles (403) and a missing key", async () => {
    expect((await submit(bill.id, {}, { as: await makeUser('worker') })).status).toBe(404);
    expect((await submit(bill.id, {}, { as: customer })).status).toBe(403);
    expect((await submit(bill.id, {}, { key: null })).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('replays a repeat with the same key and file without saving anything twice', async () => {
    const key = newKey();
    const a = await submit(bill.id, {}, { key });
    const count = filesOnDisk().length;
    const b = await submit(bill.id, {}, { key });
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);
    expect(filesOnDisk().length).toBe(count);
    expect(await db.WorkerProof.count()).toBe(1);
  });
});

describe('admin proof review', () => {
  const sent = async () => (await submit()).body.data.proof;
const accountBalance = async (a) => Number((await db.Account.findByPk(a.id)).balancePaise);

  it('lists proofs waiting for review (oldest first) with a private screenshot link', async () => {
    const proof = await sent();
    const res = await call('get', '/admin/proofs');
    expect(res.body).toMatchObject({ total: 1 });
    expect(res.body.data[0]).toMatchObject({
      id: proof.id, status: 'submitted', worker: { id: worker.id, name: 'Sunil Yadav' }, paidFromAccount: { id: account.id },
      bill: { amountPaise: 4523000, card: { name: 'HDFC Millennia', last4: '4821' }, customer: { name: 'Ramesh Patel' } },
      screenshotUrl: `/api/v1/admin/proofs/${proof.id}/screenshot`,
    });
    expect((await call('get', '/admin/proofs?status=approved')).body.total).toBe(0);
    expect((await call('get', '/admin/proofs?status=pending')).status).toBe(400);

    const img = await call('get', res.body.data[0].screenshotUrl.replace('/api/v1', ''));
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['cache-control']).toBe('private, no-store');
    expect((await call('get', `/admin/proofs/${proof.id}/screenshot`, undefined, { as: worker })).status).toBe(403);
    expect((await call('get', '/admin/proofs/00000000-0000-4000-8000-000000000999/screenshot')).status).toBe(404);
  });

  it('approve: bill due, task verified, wallet up by bill + charge, one ledger entry, worker and customer notified', async () => {
    const proof = await sent();
    const res = await call('post', `/admin/proofs/${proof.id}/approve`);
    expect(res.status).toBe(200);
    expect(res.body.data.proof).toMatchObject({ status: 'approved' });
    expect(res.body.data.bill).toMatchObject({ status: 'due', taskStatus: 'verified' });
    expect(await accountBalance(account)).toBe(-4523000); // the card bill was paid out of this account

    const c = await db.Customer.findByPk(customer.id);
    expect(c.walletBalancePaise).toBe(-4590800);
    expect(await db.WalletEntry.findAll()).toEqual([
      expect.objectContaining({ customerId: customer.id, billId: bill.id, type: 'bill_paid', amountPaise: -4590800, balanceAfterPaise: -4590800, workerProofId: proof.id }),
    ]);
    expect(await findWalletMismatches(db.sequelize)).toEqual([]);
    expect((await db.Bill.findByPk(bill.id)).proofApprovedAt).toBeTruthy();
    expect(await auditRows({ action: 'proof.approved', entityId: proof.id })).toEqual([
      expect.objectContaining({ actorId: admin.id, after: expect.objectContaining({ walletAmountPaise: -4590800, walletBalanceAfterPaise: -4590800 }) }),
    ]);
    expect(await notes(worker.id)).toEqual([expect.objectContaining({ type: 'proof.approved', title: 'Proof verified' })]);
    expect(await notes(customer.id)).toEqual([expect.objectContaining({ type: 'bill.due', title: 'Your card bill is paid. Please pay ₹45,908.00' })]);

    // Shows in the worker's history.
    const hist = await call('get', '/worker/history', undefined, { as: worker });
    expect(hist.body.data).toEqual([expect.objectContaining({ id: proof.id, status: 'approved', bill: expect.objectContaining({ card: { name: 'HDFC Millennia', last4: '4821' } }) })]);
    expect((await call('get', '/worker/history?from=2000-01-01&to=2000-01-31', undefined, { as: worker })).body.total).toBe(0);
    expect((await call('get', '/worker/history?from=2026-12-10&to=2026-12-01', undefined, { as: worker })).status).toBe(400);
  });

  it('a second approve (double tap with a new key) is 409 and adds no second wallet entry; same key replays', async () => {
    const proof = await sent();
    const key = newKey();
    const a = await call('post', `/admin/proofs/${proof.id}/approve`, undefined, { key });
    const b = await call('post', `/admin/proofs/${proof.id}/approve`, undefined, { key });
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);
    const c = await call('post', `/admin/proofs/${proof.id}/approve`);
    expect(c.status).toBe(409);
    expect(c.body.error.code).toBe('INVALID_STATE');
    expect(await db.WalletEntry.count()).toBe(1);
  });

  it('reject with a reason sends the task back; the worker re-submits and the new proof is approved', async () => {
    const proof = await sent();
    const reason = 'Screenshot is cut off, reference ID not visible';
    const res = await call('post', `/admin/proofs/${proof.id}/reject`, { reason });
    expect(res.body.data.proof).toMatchObject({ status: 'rejected', rejectReason: reason });
    expect(res.body.data.bill).toMatchObject({ status: 'with_worker', taskStatus: 'rejected', workerId: worker.id });
    expect(await accountBalance(account)).toBe(0); // a rejected proof moves no money
    expect(await notes(worker.id)).toEqual([expect.objectContaining({ type: 'proof.rejected', title: 'Proof rejected', body: reason })]);
    expect(await db.WalletEntry.count()).toBe(0);

    const task = await call('get', `/worker/tasks/${bill.id}`, undefined, { as: worker });
    expect(task.body.data).toMatchObject({ taskStatus: 'rejected', lastRejectReason: reason });

    // The old reference ID stays used; a new upload needs its own.
    expect((await submit()).body.error.code).toBe('DUPLICATE_REFERENCE');
    const again = await submit(bill.id, { referenceId: 'HDFC2612059999' });
    expect(again.status).toBe(201);
    expect((await call('post', `/admin/proofs/${again.body.data.proof.id}/approve`)).body.data.bill.status).toBe('due');
    expect(await db.WorkerProof.count({ where: { billId: bill.id } })).toBe(2);
    expect((await db.Customer.findByPk(customer.id)).walletBalancePaise).toBe(-4590800);
  });

  it('reject needs a reason; review is admin only; unknown proof is 404; approve takes no body', async () => {
    const proof = await sent();
    expect((await call('post', `/admin/proofs/${proof.id}/reject`, {})).status).toBe(400);
    expect((await call('post', `/admin/proofs/${proof.id}/approve`, { amount: 1 })).status).toBe(400);
    expect((await call('post', `/admin/proofs/${proof.id}/approve`, undefined, { as: worker })).status).toBe(403);
    expect((await call('post', `/admin/proofs/${proof.id}/reject`, { reason: 'Nope nope' }, { as: customer })).status).toBe(403);
    expect((await call('post', '/admin/proofs/00000000-0000-4000-8000-000000000999/approve')).status).toBe(404);
    expect((await call('post', `/admin/proofs/${proof.id}/approve`, undefined, { key: null })).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const key = newKey();
    const a = await call('post', `/admin/proofs/${proof.id}/reject`, { reason: 'Blurry image' }, { key });
    const b = await call('post', `/admin/proofs/${proof.id}/reject`, { reason: 'Blurry image' }, { key });
    expect(b.body).toEqual(a.body);
    expect(await auditRows({ action: 'proof.rejected' })).toHaveLength(1);
  });
});

describe('GET /worker/history/export', () => {
  it('exports only own proofs of the period as CSV; workers only', async () => {
    const g = await fx.graph();
    const me = await makeUser('worker'); // graph's worker still has a temporary password
    const other = await makeUser('worker');
    const mine = await fx.proof({ billId: g.bill.id, workerId: me.id, accountId: g.account.id });
    const otherBill = await fx.bill({ customerId: g.customer.userId, cardId: g.card.id, createdBy: g.admin.id });
    const theirs = await fx.proof({ billId: otherBill.id, workerId: other.id, accountId: g.account.id });
    const get = (q = '', as = me) => api().get(`/api/v1/worker/history/export${q}`).set(bearer(as));

    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    const lines = res.text.trim().split('\r\n');
    expect(lines[0]).toContain('Date,Customer,Card,Paid from,Reference ID,Status,Amount (Rs)');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(new RegExp(`${g.account.name},${mine.referenceId},submitted,45230\\.00$`));
    expect(res.text).not.toContain(theirs.referenceId);

    await db.sequelize.query("UPDATE worker_proofs SET created_at = created_at - interval '40 days' WHERE id = :id", { replacements: { id: mine.id } });
    expect((await get('?period=month')).text.trim().split('\r\n')).toHaveLength(1);
    expect((await get('?period=year')).status).toBe(400);
    expect((await get('', await makeUser('customer'))).status).toBe(403);
  });
});
