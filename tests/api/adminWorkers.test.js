const { db, resetDb } = require('../helpers/db');
const { makeUser, bearer, api, newKey, auditRows } = require('../helpers/api');
const fx = require('../helpers/fixtures');

let admin;
beforeEach(async () => {
  await resetDb();
  admin = await makeUser('admin');
});

const call = (method, path, body, { as = admin, key } = {}) => {
  const req = api()[method](`/api/v1/admin${path}`).set(bearer(as));
  if (key) req.set('Idempotency-Key', key);
  return body === undefined ? req : req.send(body);
};

// A bill on a worker's list with the given task status.
async function task(worker, taskStatus, over = {}) {
  const cust = await makeUser('customer');
  const card = await fx.card(cust.id);
  return fx.bill(
    { customerId: cust.id, cardId: card.id, createdBy: admin.id },
    { workerId: worker.id, taskStatus, status: 'with_worker', assignedAt: new Date(), ...over }
  );
}

describe('GET /admin/workers', () => {
  it('lists workers with their open task count, sortable by it', async () => {
    const busy = await makeUser('worker', { name: 'Imran Shaikh' });
    const idle = await makeUser('worker', { name: 'Priya Nair' });
    await task(busy, 'to_pay');
    await task(busy, 'rejected');
    await task(busy, 'verified', { status: 'due' }); // finished: not open
    await makeUser('customer');

    const res = await call('get', '/workers?sort=-openTaskCount');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.data.map((w) => [w.id, w.openTaskCount])).toEqual([[busy.id, 2], [idle.id, 0]]);
    expect(res.body.data[0]).not.toHaveProperty('passwordHash');
  });

  it('filters, validates and is admin only', async () => {
    await makeUser('worker', { status: 'inactive' });
    expect((await call('get', '/workers?status=inactive')).body.total).toBe(1);
    expect((await call('get', '/workers?sort=walletBalance')).status).toBe(400);
    expect((await call('get', '/workers', undefined, { as: await makeUser('worker') })).status).toBe(403);
  });
});

describe('PATCH /admin/workers/:id', () => {
  it('edits and deactivates a worker with no open tasks; tokens are revoked; audited', async () => {
    const worker = await makeUser('worker');
    const headers = bearer(worker);
    const res = await call('patch', `/workers/${worker.id}`, { name: 'Imran S.', status: 'inactive' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'Imran S.', status: 'inactive' });
    expect((await api().get('/api/v1/auth/me').set(headers)).status).toBe(401);
    const [log] = await auditRows({ action: 'worker.updated', entityId: worker.id });
    expect(log.after).toMatchObject({ status: 'inactive' });
  });

  it('refuses to deactivate a worker with open tasks (409 WORKER_HAS_OPEN_TASKS) and changes nothing', async () => {
    const worker = await makeUser('worker');
    await task(worker, 'proof_sent', { status: 'proof_to_review' });
    const res = await call('patch', `/workers/${worker.id}`, { status: 'inactive' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('WORKER_HAS_OPEN_TASKS');
    expect((await worker.reload()).status).toBe('active');
    expect(await auditRows({})).toHaveLength(0);
  });

  it('404 for a customer id, 400 for bad input, 403 for the worker themself', async () => {
    const cust = await makeUser('customer');
    const worker = await makeUser('worker');
    expect((await call('patch', `/workers/${cust.id}`, { status: 'inactive' })).status).toBe(404);
    expect((await call('patch', `/workers/${worker.id}`, { mobile: '123' })).status).toBe(400);
    expect((await call('patch', `/workers/${worker.id}`, { name: 'Self Rename' }, { as: worker })).status).toBe(403);
  });

  it('a double tap with the same key deactivates once', async () => {
    const worker = await makeUser('worker');
    const key = newKey();
    const results = await Promise.all([1, 2].map(() => call('patch', `/workers/${worker.id}`, { status: 'inactive' }, { key })));
    expect(results.map((r) => r.status).sort()).toEqual(expect.arrayContaining([200]));
    expect(await auditRows({ action: 'worker.updated' })).toHaveLength(1);
    expect((await worker.reload()).tokenVersion).toBe(1);
  });
});

describe('GET /admin/workers/:id/report', () => {
  it('counts approved and rejected proofs reviewed in the India-time date range', async () => {
    const worker = await makeUser('worker');
    const account = await fx.account();
    const assignedAt = new Date('2026-11-10T04:00:00Z');
    const bill = await task(worker, 'verified', { status: 'due', assignedAt });
    const ids = { billId: bill.id, workerId: worker.id, accountId: account.id };

    // Rejected on 10 Nov, approved on 30 Nov 23:30 IST (= 18:00 UTC, still 30 Nov in India).
    await fx.proof(ids, { status: 'rejected', rejectReason: 'Blurry', reviewedBy: admin.id, reviewedAt: new Date('2026-11-10T08:00:00Z') });
    const approved = await fx.proof(ids, { status: 'approved', reviewedBy: admin.id, reviewedAt: new Date('2026-11-30T18:00:00Z') });
    await db.sequelize.query('UPDATE worker_proofs SET created_at = :t WHERE id = :id', {
      replacements: { t: new Date('2026-11-10T07:00:00Z'), id: approved.id }, // 3 h after assignment
    });
    // Reviewed 1 Dec 00:30 IST: outside a November report.
    await fx.proof(ids, { status: 'approved', reviewedBy: admin.id, reviewedAt: new Date('2026-11-30T19:00:00Z') });

    const res = await call('get', `/workers/${worker.id}/report?from=2026-11-01&to=2026-11-30`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      worker: { id: worker.id },
      tasksDone: 1,
      amountPaidPaise: 4523000,
      amountPaid: '₹45,230.00',
      rejections: 1,
      avgHoursToProof: 3,
      openTasks: 0,
    });
  });

  it('returns zeros for an empty range', async () => {
    const worker = await makeUser('worker');
    const res = await call('get', `/workers/${worker.id}/report?from=2026-01-01&to=2026-01-31`);
    expect(res.body.data).toMatchObject({ tasksDone: 0, amountPaidPaise: 0, rejections: 0, avgHoursToProof: null });
  });

  it.each([
    ['missing to', 'from=2026-11-01'],
    ['to before from', 'from=2026-11-30&to=2026-11-01'],
    ['over 366 days', 'from=2025-01-01&to=2026-01-02'],
    ['not a real date', 'from=2026-02-30&to=2026-03-01'],
    ['a timestamp', 'from=2026-11-01T00:00:00Z&to=2026-11-30'],
  ])('rejects %s', async (_, q) => {
    const worker = await makeUser('worker');
    expect((await call('get', `/workers/${worker.id}/report?${q}`)).status).toBe(400);
  });

  it('404 for a customer id, 403 for a worker', async () => {
    const cust = await makeUser('customer');
    const worker = await makeUser('worker');
    expect((await call('get', `/workers/${cust.id}/report?from=2026-11-01&to=2026-11-30`)).status).toBe(404);
    expect((await call('get', `/workers/${worker.id}/report?from=2026-11-01&to=2026-11-30`, undefined, { as: worker })).status).toBe(403);
  });
});
