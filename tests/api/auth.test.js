const jwt = require('jsonwebtoken');
const env = require('../../src/config/env');
const { db, resetDb } = require('../helpers/db');
const { PASSWORD, makeUser, bearer, api, newKey, auditRows } = require('../helpers/api');

const signIn = (mobile, password = PASSWORD) => api().post('/api/v1/auth/sign-in').send({ mobile, password });
const GENERIC = { error: { code: 'INVALID_CREDENTIALS', message: 'Incorrect mobile number or password' } };

beforeEach(resetDb);

describe('POST /auth/sign-in', () => {
  it('signs in with mobile + password and returns a token and the public user', async () => {
    const user = await makeUser('customer', { failedLoginCount: 3 });
    const res = await signIn(user.mobile);

    expect(res.status).toBe(200);
    expect(res.body.data.token).toEqual(expect.any(String));
    expect(res.body.data.user).toEqual({
      id: user.id, role: 'customer', name: user.name, mobile: user.mobile, status: 'active',
      mustChangePassword: false, lastLoginAt: expect.any(String), createdAt: expect.any(String),
    });
    const fresh = await db.User.findByPk(user.id);
    expect(fresh.failedLoginCount).toBe(0);
    expect(fresh.lastLoginAt).not.toBeNull();

    const me = await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${res.body.data.token}`);
    expect(me.body.data.id).toBe(user.id);
  });

  it('gives the same answer for a wrong password, an unknown number and an inactive account', async () => {
    const user = await makeUser('worker');
    const inactive = await makeUser('worker', { status: 'inactive' });

    for (const res of [await signIn(user.mobile, 'wrong-pass1'), await signIn('9000000000'), await signIn(inactive.mobile)]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(GENERIC);
    }
  });

  it('validates the body and rejects unknown fields', async () => {
    const bad = await api().post('/api/v1/auth/sign-in').send({ mobile: '12345', password: 'x' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    expect(bad.body.error.details[0].field).toBe('mobile');

    const extra = await api().post('/api/v1/auth/sign-in').send({ mobile: '9876543210', password: 'x', role: 'admin' });
    expect(extra.status).toBe(400);
  });

  it('locks the account for 15 minutes after 5 wrong passwords, then unlocks', async () => {
    const user = await makeUser('customer');
    for (let i = 0; i < 5; i += 1) expect((await signIn(user.mobile, 'wrong-pass1')).status).toBe(401);

    const locked = await db.User.findByPk(user.id);
    expect(locked.failedLoginCount).toBe(0);
    const minutes = (locked.lockedUntil - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);
    expect(await auditRows({ action: 'user.locked', entityId: user.id })).toHaveLength(1);

    const whileLocked = await signIn(user.mobile); // right password, still refused, same generic answer
    expect(whileLocked.status).toBe(401);
    expect(whileLocked.body).toEqual(GENERIC);

    await locked.update({ lockedUntil: new Date(Date.now() - 1000) });
    expect((await signIn(user.mobile)).status).toBe(200);
  });

  it('counts simultaneous wrong passwords atomically (concurrency)', async () => {
    const user = await makeUser('customer');
    await Promise.all(Array.from({ length: 5 }, () => signIn(user.mobile, 'wrong-pass1')));
    const fresh = await db.User.findByPk(user.id);
    expect(fresh.lockedUntil).not.toBeNull();
  });
});

describe('GET /auth/me and token checks', () => {
  it('returns only the signed-in user', async () => {
    const user = await makeUser('worker');
    await makeUser('worker');
    const res = await api().get('/api/v1/auth/me').set(bearer(user));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: user.id, role: 'worker' });
    expect(res.body.data).not.toHaveProperty('passwordHash');
  });

  it.each([
    ['no token', {}],
    ['a malformed token', { Authorization: 'Bearer not-a-jwt' }],
    ['a token signed with another secret', { Authorization: `Bearer ${jwt.sign({ tv: 0 }, 'x'.repeat(40), { subject: '00000000-0000-4000-8000-000000000001' })}` }],
    ['a token whose subject is not a uuid', { Authorization: `Bearer ${jwt.sign({ tv: 0 }, env.JWT_SECRET, { subject: 'abc' })}` }],
  ])('rejects %s with 401', async (_, headers) => {
    const res = await api().get('/api/v1/auth/me').set(headers);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('revokes tokens on deactivation and on a token_version change', async () => {
    const user = await makeUser('customer');
    const headers = bearer(user);
    await user.update({ tokenVersion: 1 });
    expect((await api().get('/api/v1/auth/me').set(headers)).status).toBe(401);

    const other = await makeUser('customer');
    const h2 = bearer(other);
    await other.update({ status: 'inactive' });
    expect((await api().get('/api/v1/auth/me').set(h2)).status).toBe(401);
  });

  it('takes the role from the database, not from the token', async () => {
    const worker = await makeUser('worker');
    const forged = jwt.sign({ role: 'admin', tv: 0 }, env.JWT_SECRET, { subject: worker.id }); // claims admin
    const res = await api().post('/api/v1/admin/workers').set('Authorization', `Bearer ${forged}`)
      .send({ name: 'X Y', mobile: '9111111111', tempPassword: 'Temp1234x' });
    expect(res.status).toBe(403);
  });

  it('has no way for customers or workers to edit their own name or number', async () => {
    const user = await makeUser('customer');
    for (const method of ['patch', 'put']) {
      const res = await api()[method]('/api/v1/auth/me').set(bearer(user)).send({ name: 'New Name' });
      expect(res.status).toBe(404);
    }
  });
});

describe('POST /auth/change-password', () => {
  const change = (user, body, headers = bearer(user)) => api().post('/api/v1/auth/change-password').set(headers).send(body);

  it('changes the password, clears the flag, revokes old tokens and is audited', async () => {
    const user = await makeUser('customer', { mustChangePassword: true });
    const headers = bearer(user);
    const res = await change(user, { currentPassword: PASSWORD, newPassword: 'NewPass2026' }, headers);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: user.id, mustChangePassword: false });
    expect((await api().get('/api/v1/auth/me').set(headers)).status).toBe(401); // old token revoked
    expect((await signIn(user.mobile, PASSWORD)).status).toBe(401);
    expect((await signIn(user.mobile, 'NewPass2026')).status).toBe(200);

    const [log] = await auditRows({ action: 'user.password_changed', entityId: user.id });
    expect(log.actorType).toBe('customer');
    expect(log.actorId).toBe(user.id);
    expect(JSON.stringify(log)).not.toMatch(/NewPass2026|passwordHash/);
  });

  it('rejects a wrong current password, the same password and a weak one', async () => {
    const user = await makeUser('worker');
    expect((await change(user, { currentPassword: 'nope1234', newPassword: 'NewPass2026' })).body.error.code).toBe('INVALID_CURRENT_PASSWORD');
    expect((await change(user, { currentPassword: PASSWORD, newPassword: PASSWORD })).body.error.code).toBe('SAME_PASSWORD');

    const weak = await change(user, { currentPassword: PASSWORD, newPassword: 'onlyletters' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.details[0].message).toMatch(/digit/);
    expect((await change(user, { currentPassword: PASSWORD, newPassword: 'NewPass2026', x: 1 })).status).toBe(400);
  });
});

describe('temporary passwords', () => {
  it('blocks every non-auth route until the password is changed', async () => {
    const admin = await makeUser('admin', { mustChangePassword: true });
    const body = { name: 'Imran Shaikh', mobile: '9123456780', tempPassword: 'Temp1234x' };

    const blocked = await api().post('/api/v1/admin/workers').set(bearer(admin)).send(body);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await api().get('/api/v1/auth/me').set(bearer(admin))).body.data.mustChangePassword).toBe(true);

    await api().post('/api/v1/auth/change-password').set(bearer(admin)).send({ currentPassword: PASSWORD, newPassword: 'NewPass2026' });
    const token = (await signIn(admin.mobile, 'NewPass2026')).body.data.token;
    expect((await api().post('/api/v1/admin/workers').set('Authorization', `Bearer ${token}`).send(body)).status).toBe(201);
  });
});

describe('POST /auth/push-token', () => {
  const register = (user, body, key) => {
    const req = api().post('/api/v1/auth/push-token').set(bearer(user));
    if (key) req.set('Idempotency-Key', key);
    return req.send(body);
  };

  it('registers a device token, and moves it when another user signs in on the same device', async () => {
    const a = await makeUser('customer');
    const b = await makeUser('worker');
    expect((await register(a, { token: 'fcm-device-1', platform: 'android' })).status).toBe(200);
    expect((await register(b, { token: 'fcm-device-1', platform: 'android' })).status).toBe(200);

    const rows = await db.DeviceToken.findAll();
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(b.id);
  });

  it('validates the platform', async () => {
    const a = await makeUser('customer');
    expect((await register(a, { token: 'x', platform: 'web' })).status).toBe(400);
  });

  it('replays a repeated request with the same Idempotency-Key, and refuses the key for a different body', async () => {
    const a = await makeUser('customer');
    const key = newKey();
    const first = await register(a, { token: 'fcm-2', platform: 'ios' }, key);
    const repeat = await register(a, { token: 'fcm-2', platform: 'ios' }, key);

    expect(repeat.status).toBe(first.status);
    expect(repeat.body).toEqual(first.body);
    expect(repeat.headers['idempotent-replayed']).toBe('true');
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const reused = await register(a, { token: 'fcm-3', platform: 'ios' }, key);
    expect(reused.status).toBe(422);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('rejects a key that is not a UUID', async () => {
    const a = await makeUser('customer');
    const res = await register(a, { token: 'fcm-4', platform: 'ios' }, 'abc');
    expect(res.body.error.code).toBe('INVALID_IDEMPOTENCY_KEY');
  });
});
