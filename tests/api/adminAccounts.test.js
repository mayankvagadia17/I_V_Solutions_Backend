const fs = require('fs');
const path = require('path');
const { db, resetDb } = require('../helpers/db');
const { makeUser, bearer, api, newKey, auditRows } = require('../helpers/api');
const fx = require('../helpers/fixtures');
const { uploadDir } = require('../../src/config/storage');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPG = Buffer.from('ffd8ffe000104a464946', 'hex');
const sbi = { name: 'I V Solutions SBI Current', holderName: 'Suresh Mehta', upiId: 'IVSolutions@SBI', bankName: 'SBI', accountLast4: '7702', balance: 125000.5 };

let admin;
beforeEach(async () => {
  await resetDb();
  admin = await makeUser('admin');
});

const filesOnDisk = () => (fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir).filter((f) => f !== '.gitkeep') : []);
const call = (method, p, body, { as = admin, key } = {}) => {
  const req = api()[method](`/api/v1/admin${p}`).set(bearer(as));
  if (key) req.set('Idempotency-Key', key);
  return body === undefined ? req : req.send(body);
};
const uploadQr = (id, buf = PNG, { as = admin, key } = {}) => {
  const req = api().post(`/api/v1/admin/accounts/${id}/qr`).set(bearer(as));
  if (key) req.set('Idempotency-Key', key);
  return req.attach('qr', buf, { filename: 'qr.png', contentType: 'image/png' });
};

describe('accounts CRUD', () => {
  it('creates an account: balance in rupees stored as paise, UPI lowercased, audited', async () => {
    const res = await call('post', '/accounts', sbi);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'I V Solutions SBI Current', upiId: 'ivsolutions@sbi', balancePaise: 12500050, balance: '₹1,25,000.50', status: 'active', qrUrl: null });
    expect(res.body.data).not.toHaveProperty('qrKey');
    expect((await db.Account.findByPk(res.body.data.id)).balancePaise).toBe(12500050);
    expect(await auditRows({ action: 'account.created' })).toHaveLength(1);
  });

  it.each([
    ['a negative balance', { ...sbi, balance: -1 }],
    ['3 decimals', { ...sbi, balance: 10.005 }],
    ['a bad UPI ID', { ...sbi, upiId: 'not a upi' }],
    ['a full account number', { ...sbi, accountLast4: '123456787702' }],
    ['an unknown field', { ...sbi, qrKey: '../../etc/passwd' }],
  ])('rejects %s', async (_, body) => {
    expect((await call('post', '/accounts', body)).status).toBe(400);
    expect(await db.Account.count()).toBe(0);
  });

  it('returns 409 UPI_TAKEN for a UPI ID already used', async () => {
    await call('post', '/accounts', sbi);
    const res = await call('post', '/accounts', { ...sbi, name: 'Other', upiId: 'IVSOLUTIONS@sbi' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('UPI_TAKEN');
  });

  it('lists accounts by name with a status filter', async () => {
    await fx.account({ name: 'Zeta' });
    await fx.account({ name: 'Alpha', status: 'inactive' });
    const all = await call('get', '/accounts');
    expect(all.body).toMatchObject({ total: 2, page: 1 });
    expect(all.body.data.map((a) => a.name)).toEqual(['Alpha', 'Zeta']);
    expect((await call('get', '/accounts?status=active')).body.data.map((a) => a.name)).toEqual(['Zeta']);
    expect((await call('get', '/accounts?status=closed')).status).toBe(400);
  });

  it('updates the balance only with a reason, audited as its own action with before/after', async () => {
    const acc = await fx.account({ balancePaise: 100000 });
    expect((await call('patch', `/accounts/${acc.id}`, { balance: 2000 })).status).toBe(400); // no reason
    expect((await call('patch', `/accounts/${acc.id}`, { name: 'Renamed', reason: 'why' })).status).toBe(400); // reason without balance

    const res = await call('patch', `/accounts/${acc.id}`, { balance: 1719.08, reason: 'Bank statement 7 Dec' });
    expect(res.status).toBe(200);
    expect(res.body.data.balancePaise).toBe(171908);

    const [log] = await auditRows({ action: 'account.balance_updated', entityId: acc.id });
    expect(log).toMatchObject({ reason: 'Bank statement 7 Dec', actorId: admin.id });
    expect(log.before.balancePaise).toBe(100000);
    expect(log.after.balancePaise).toBe(171908);
  });

  it('deactivates and reactivates, and clears optional fields', async () => {
    const acc = await fx.account({ upiId: 'a@sbi' });
    const res = await call('patch', `/accounts/${acc.id}`, { status: 'inactive', upiId: null });
    expect(res.body.data).toMatchObject({ status: 'inactive', upiId: null });
    expect((await auditRows({ action: 'account.updated' }))).toHaveLength(1);
    expect((await call('patch', `/accounts/${acc.id}`, { status: 'active' })).body.data.status).toBe('active');
  });

  it('detail shows recent transactions in and out of the account, newest first', async () => {
    const g = await fx.graph();
    const proof = await fx.proof({ billId: g.bill.id, workerId: g.worker.id, accountId: g.account.id });
    const payment = await fx.payment({ billId: g.bill.id, customerId: g.customer.userId, accountId: g.account.id });
    await db.sequelize.query("UPDATE customer_payments SET created_at = created_at + interval '1 minute' WHERE id = :id", {
      replacements: { id: payment.id }, // the two rows can share a millisecond; make the order certain
    });

    const res = await call('get', `/accounts/${g.account.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.recentTransactions).toEqual([
      expect.objectContaining({ type: 'customer_payment', direction: 'in', id: payment.id, amountPaise: 4590800, amount: '₹45,908.00', status: 'under_review' }),
      expect.objectContaining({ type: 'worker_proof', direction: 'out', id: proof.id, amountPaise: 4523000, referenceId: proof.referenceId, status: 'submitted' }),
    ]);
  });

  it('exports the transactions of a period as CSV', async () => {
    const g = await fx.graph();
    const proof = await fx.proof({ billId: g.bill.id, workerId: g.worker.id, accountId: g.account.id });
    const payment = await fx.payment({ billId: g.bill.id, customerId: g.customer.userId, accountId: g.account.id });
    await db.sequelize.query("UPDATE worker_proofs SET created_at = created_at - interval '40 days' WHERE id = :id", { replacements: { id: proof.id } });
    const url = `/accounts/${g.account.id}/transactions/export`;

    const all = await call('get', url);
    expect(all.status).toBe(200);
    expect(all.headers['content-type']).toMatch(/text\/csv/);
    const lines = all.text.trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(all.text.startsWith('\uFEFF')).toBe(true); // trim() above drops the BOM
    expect(lines[0]).toBe('Date,Type,Customer,Card,Worker,Worker mobile,Reference ID,Status,In (Rs),Out (Rs)');
    expect(lines[1]).toContain(`Card bill paid`);
    expect(lines[1]).toContain(`,${g.worker.name},${g.worker.mobile},`);
    expect(lines[1]).toMatch(new RegExp(`${proof.referenceId},submitted,,45230\\.00$`));
    expect(lines[2]).toMatch(new RegExp(`${payment.referenceId},under_review,45908\\.00,$`));

    for (const period of ['today', 'week', 'month']) {
      const res = await call('get', `${url}?period=${period}`);
      expect(res.text.trim().split('\r\n')).toHaveLength(2); // the 40-day-old proof is left out
      expect(res.text).toContain(payment.referenceId);
    }
    expect((await call('get', `${url}?period=year`)).status).toBe(400);
    expect((await call('get', '/accounts/00000000-0000-4000-8000-000000000999/transactions/export')).status).toBe(404);
    expect((await call('get', url, undefined, { as: await makeUser('customer') })).status).toBe(403);
  });

  it('a period starts at India midnight: today, Monday of this week, the 1st of this month', () => {
    const { periodStart } = require('../../src/services/accounts');
    expect(periodStart('today', '2026-12-18').toISOString()).toBe('2026-12-17T18:30:00.000Z'); // a Friday
    expect(periodStart('week', '2026-12-18').toISOString()).toBe('2026-12-13T18:30:00.000Z'); // Monday 14 Dec
    expect(periodStart('week', '2026-12-20').toISOString()).toBe('2026-12-13T18:30:00.000Z'); // Sunday belongs to the same week
    expect(periodStart('month', '2026-12-18').toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(periodStart('all')).toBeNull();
  });

  it('404 unknown account; admin only; a repeated create makes one account', async () => {
    expect((await call('get', '/accounts/00000000-0000-4000-8000-000000000999')).status).toBe(404);
    expect((await call('patch', '/accounts/00000000-0000-4000-8000-000000000999', { name: 'Nope Nope' })).status).toBe(404);
    expect((await call('get', '/accounts', undefined, { as: await makeUser('customer') })).status).toBe(403);
    expect((await call('post', '/accounts', sbi, { as: await makeUser('worker') })).status).toBe(403);

    const key = newKey();
    const first = await call('post', '/accounts', sbi, { key });
    const repeat = await call('post', '/accounts', sbi, { key });
    expect(repeat.body).toEqual(first.body);
    expect(await db.Account.count()).toBe(1);
  });
});

describe('account QR', () => {
  afterAll(() => {
    for (const f of filesOnDisk()) fs.rmSync(path.join(uploadDir, f));
  });

  it('uploads a QR under a random name, serves it only to admins, and replaces the old file', async () => {
    const acc = await fx.account();
    const res = await uploadQr(acc.id);
    expect(res.status).toBe(200);
    expect(res.body.data.qrUrl).toBe(`/api/v1/admin/accounts/${acc.id}/qr`);
    const firstKey = (await acc.reload()).qrKey;
    expect(firstKey).toMatch(/^[0-9a-f-]{36}\.png$/);

    const img = await call('get', `/accounts/${acc.id}/qr`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['cache-control']).toBe('private, no-store');
    expect(Buffer.compare(img.body, PNG)).toBe(0);

    expect((await api().get(`/api/v1/admin/accounts/${acc.id}/qr`)).status).toBe(401);
    expect((await call('get', `/accounts/${acc.id}/qr`, undefined, { as: await makeUser('customer') })).status).toBe(403);

    await uploadQr(acc.id, JPG);
    const secondKey = (await acc.reload()).qrKey;
    expect(secondKey).toMatch(/\.jpg$/);
    expect(filesOnDisk()).toContain(secondKey);
    expect(filesOnDisk()).not.toContain(firstKey);
    expect(await auditRows({ action: 'account.qr_uploaded', entityId: acc.id })).toHaveLength(2);
  });

  it('rejects a fake image and leaves no file; 404 with no file left for an unknown account', async () => {
    const before = filesOnDisk().length;
    const acc = await fx.account();
    const fake = await uploadQr(acc.id, Buffer.from('<?php echo 1; ?>'));
    expect(fake.status).toBe(400);
    expect(fake.body.error.code).toBe('INVALID_FILE_TYPE');

    expect((await uploadQr('00000000-0000-4000-8000-000000000999')).status).toBe(404);
    expect(filesOnDisk()).toHaveLength(before);
    expect((await call('get', `/accounts/${acc.id}/qr`)).status).toBe(404); // no QR yet
  });

  it('replays a repeated upload (same key, same file) without saving a second file', async () => {
    const acc = await fx.account();
    const key = newKey();
    const first = await uploadQr(acc.id, PNG, { key });
    const count = filesOnDisk().length;
    const repeat = await uploadQr(acc.id, PNG, { key });
    expect(repeat.headers['idempotent-replayed']).toBe('true');
    expect(repeat.body).toEqual(first.body);
    expect(filesOnDisk()).toHaveLength(count);

    const other = await uploadQr(acc.id, JPG, { key }); // same key, different file
    expect(other.status).toBe(422);
    expect(other.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });
});
