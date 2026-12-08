const { db, resetDb } = require('../helpers/db');
const { PASSWORD, makeUser, bearer, api, newKey, auditRows } = require('../helpers/api');

const ramesh = { name: 'Ramesh Patel', mobile: '9988776655', tempPassword: 'Temp1234x' };

let admin;
beforeEach(async () => {
  await resetDb();
  admin = await makeUser('admin');
});

const post = (path, body, { as = admin, key } = {}) => {
  const req = api().post(`/api/v1/admin${path}`).set(bearer(as));
  if (key) req.set('Idempotency-Key', key);
  return req.send(body);
};

describe('POST /admin/customers and /admin/workers', () => {
  it('creates a customer with a temporary password, a customers row and an audit row', async () => {
    const res = await post('/customers', ramesh).set('X-Request-Id', 'req-123');

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ role: 'customer', name: 'Ramesh Patel', mobile: '9988776655', mustChangePassword: true, status: 'active' });
    expect(res.body.data).not.toHaveProperty('passwordHash');

    const customer = await db.Customer.findByPk(res.body.data.id);
    expect(customer.walletBalancePaise).toBe(0);

    const [log] = await auditRows({ action: 'customer.created' });
    expect(log).toMatchObject({ actorType: 'admin', actorId: admin.id, entityType: 'user', entityId: res.body.data.id, requestId: 'req-123' });
    expect(JSON.stringify(log)).not.toMatch(/Temp1234x|passwordHash/);

    const signIn = await api().post('/api/v1/auth/sign-in').send({ mobile: ramesh.mobile, password: ramesh.tempPassword });
    expect(signIn.body.data.user.mustChangePassword).toBe(true);
  });

  it('creates a worker without a customers row', async () => {
    const res = await post('/workers', { ...ramesh, name: 'Imran Shaikh' });
    expect(res.status).toBe(201);
    expect(res.body.data.role).toBe('worker');
    expect(await db.Customer.count()).toBe(0);
  });

  it.each([
    ['a missing password', { name: 'A B', mobile: '9988776655' }],
    ['a weak password', { ...ramesh, tempPassword: 'short1' }],
    ['a bad mobile', { ...ramesh, mobile: '5988776655' }],
    ['an unknown field (role escalation attempt)', { ...ramesh, role: 'admin' }],
  ])('rejects %s', async (_, body) => {
    const res = await post('/customers', body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await db.User.count()).toBe(1); // only the admin
  });

  it('refuses workers, customers and anonymous callers', async () => {
    const worker = await makeUser('worker');
    const customer = await makeUser('customer');
    expect((await post('/customers', ramesh, { as: worker })).status).toBe(403);
    expect((await post('/workers', ramesh, { as: customer })).status).toBe(403);
    expect((await api().post('/api/v1/admin/customers').send(ramesh)).status).toBe(401);
  });

  it('returns 409 MOBILE_TAKEN for a duplicate number and writes no audit row', async () => {
    await post('/customers', ramesh);
    const dup = await post('/workers', { ...ramesh, name: 'Someone Else' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('MOBILE_TAKEN');
    expect(await auditRows({})).toHaveLength(1);
  });

  it('replays a repeated request: same response, one user created', async () => {
    const key = newKey();
    const first = await post('/customers', ramesh, { key });
    const repeat = await post('/customers', ramesh, { key });

    expect(repeat.status).toBe(201);
    expect(repeat.body).toEqual(first.body);
    expect(repeat.headers['idempotent-replayed']).toBe('true');
    expect(await db.User.count({ where: { role: 'customer' } })).toBe(1);
  });

  it('two simultaneous requests with the same key create one user (concurrency)', async () => {
    const key = newKey();
    const results = await Promise.all([post('/customers', ramesh, { key }), post('/customers', ramesh, { key })]);
    const statuses = results.map((r) => r.status).sort();
    expect([[201, 201], [201, 409]]).toContainEqual(statuses); // replay or "still in progress"
    expect(await db.User.count({ where: { role: 'customer' } })).toBe(1);
  });

  it('frees the key after a failed request so the corrected request can use it', async () => {
    const key = newKey();
    expect((await post('/customers', { ...ramesh, mobile: 'bad' }, { key })).status).toBe(400);
    expect((await post('/customers', { ...ramesh, mobile: 'bad' }, { key })).status).toBe(400); // not a replay of an error
    expect(await db.IdempotencyKey.count()).toBe(0);
  });
});

describe('POST /admin/users/:id/reset-password', () => {
  const reset = (id, body = { tempPassword: 'Reset2026x' }, opts) => post(`/users/${id}/reset-password`, body, opts);

  it('sets a temporary password, clears the lockout, revokes old tokens and is audited', async () => {
    const worker = await makeUser('worker', { lockedUntil: new Date(Date.now() + 600000), failedLoginCount: 2 });
    const oldHeaders = bearer(worker);

    const res = await reset(worker.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: worker.id, mustChangePassword: true });

    expect((await api().get('/api/v1/auth/me').set(oldHeaders)).status).toBe(401);
    expect((await api().post('/api/v1/auth/sign-in').send({ mobile: worker.mobile, password: PASSWORD })).status).toBe(401);
    const signIn = await api().post('/api/v1/auth/sign-in').send({ mobile: worker.mobile, password: 'Reset2026x' });
    expect(signIn.status).toBe(200);
    expect(signIn.body.data.user.mustChangePassword).toBe(true);

    const [log] = await auditRows({ action: 'user.password_reset', entityId: worker.id });
    expect(log.before).toMatchObject({ mustChangePassword: false, tokenVersion: 0 });
    expect(log.after).toMatchObject({ mustChangePassword: true, tokenVersion: 1, lockedUntil: null });
    expect(JSON.stringify(log)).not.toMatch(/Reset2026x/);
  });

  it('refuses to reset an admin, an unknown user or a bad id', async () => {
    const other = await makeUser('admin');
    expect((await reset(other.id)).status).toBe(403);
    expect((await reset('00000000-0000-4000-8000-000000000999')).status).toBe(404);
    expect((await reset('not-a-uuid')).status).toBe(400);
    expect((await reset(other.id, { tempPassword: 'weak' })).status).toBe(400);
  });

  it('is admin-only: a customer cannot reset another user', async () => {
    const customer = await makeUser('customer');
    const victim = await makeUser('customer');
    expect((await reset(victim.id, undefined, { as: customer })).status).toBe(403);
  });
});
