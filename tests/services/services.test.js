// Direct service tests (no HTTP): the edges the API tests can't easily reach.
const jwt = require('jsonwebtoken');
const env = require('../../src/config/env');
const { db, resetDb } = require('../helpers/db');
const { makeUser } = require('../helpers/api');
const audit = require('../../src/services/audit');
const authService = require('../../src/services/auth');
const usersService = require('../../src/services/users');
const idem = require('../../src/services/idempotency');

beforeEach(resetDb);

describe('audit service', () => {
  it('refuses to write outside a transaction', async () => {
    await expect(audit.record({ actor: audit.SYSTEM, action: 'x', entityType: 'user', entityId: '00000000-0000-4000-8000-000000000001' }))
      .rejects.toThrow(/transaction/);
  });

  it('rolls back with the change it records', async () => {
    const user = await makeUser('worker');
    await expect(
      db.sequelize.transaction(async (transaction) => {
        await audit.record({ actor: audit.SYSTEM, action: 'test', entityType: 'user', entityId: user.id }, transaction);
        throw new Error('change failed');
      })
    ).rejects.toThrow('change failed');
    expect(await db.AuditLog.count()).toBe(0);
  });
});

describe('auth service', () => {
  it('issues HS256 tokens carrying the token version, and authenticates them', async () => {
    const user = await makeUser('customer', { tokenVersion: 3 });
    const token = authService.issueToken(user);
    const decoded = jwt.decode(token, { complete: true });
    expect(decoded.header.alg).toBe('HS256');
    expect(decoded.payload).toMatchObject({ sub: user.id, role: 'customer', tv: 3 });
    expect((await authService.authenticate(token)).id).toBe(user.id);
  });

  it('rejects an unsigned (alg none) token', async () => {
    const user = await makeUser('customer');
    const none = jwt.sign({ tv: 0 }, null, { algorithm: 'none', subject: user.id });
    await expect(authService.authenticate(none)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects a token for a user that no longer exists', async () => {
    const token = jwt.sign({ tv: 0 }, env.JWT_SECRET, { subject: '00000000-0000-4000-8000-000000000999' });
    await expect(authService.authenticate(token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('getMe returns 404 for an unknown user', async () => {
    await expect(authService.getMe('00000000-0000-4000-8000-000000000999')).rejects.toMatchObject({ status: 404 });
  });
});

describe('users service', () => {
  it('only creates workers and customers', async () => {
    await expect(usersService.createUser({ role: 'admin', name: 'A', mobile: '9000000001', tempPassword: 'x' }, {}))
      .rejects.toThrow(/unsupported role/);
  });
});

describe('idempotency service', () => {
  let scope;
  beforeEach(async () => {
    const user = await makeUser('admin');
    scope = { userId: user.id, key: 'a8b1c2d3-0000-4000-8000-000000000001' };
  });
  const req = (over = {}) => ({ ...scope, method: 'POST', path: '/api/v1/admin/customers', requestHash: 'h'.repeat(64), ...over });

  it('claims, stores and replays', async () => {
    expect(await idem.begin(req())).toEqual({ state: 'new' });
    await expect(idem.begin(req())).rejects.toMatchObject({ code: 'REQUEST_IN_PROGRESS' });
    await idem.complete({ ...scope, statusCode: 201, body: { data: { id: 1 } } });
    expect(await idem.begin(req())).toEqual({ state: 'replay', statusCode: 201, body: { data: { id: 1 } } });
    await expect(idem.begin(req({ requestHash: 'x'.repeat(64) }))).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    await expect(idem.begin(req({ path: '/api/v1/admin/workers' }))).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('lets a key be reused after 24 hours, or after an abandoned claim', async () => {
    await idem.begin(req());
    await db.sequelize.query(`UPDATE idempotency_keys SET created_at = now() - interval '2 minutes'`);
    expect(await idem.begin(req())).toEqual({ state: 'new' }); // abandoned claim taken over

    await idem.complete({ ...scope, statusCode: 200, body: {} });
    await db.sequelize.query(`UPDATE idempotency_keys SET expires_at = now() - interval '1 second'`);
    expect(await idem.begin(req())).toEqual({ state: 'new' }); // expired result forgotten
  });

  it('release only frees an unfinished claim', async () => {
    await idem.begin(req());
    await idem.complete({ ...scope, statusCode: 200, body: {} });
    await idem.release(scope);
    expect(await db.IdempotencyKey.count()).toBe(1);
  });

  it('keys are scoped per user', async () => {
    const other = await makeUser('admin');
    await idem.begin(req());
    expect(await idem.begin(req({ userId: other.id }))).toEqual({ state: 'new' });
  });
});
