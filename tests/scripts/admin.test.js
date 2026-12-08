const { db, resetDb } = require('../helpers/db');
const { api, bearer } = require('../helpers/api');
const { createAdmin, resetAdmin, setAdminStatus } = require('../../scripts/admin');

beforeEach(resetDb);

const signIn = (mobile, password) => api().post('/api/v1/auth/sign-in').send({ mobile, password });
const audits = (action) => db.AuditLog.findAll({ where: { action } });

it('create: an admin who must change the temporary password, audited as system', async () => {
  const admin = await createAdmin({ name: 'New Admin', mobile: '7016069040', password: 'Temp2026pass' });
  expect(admin).toMatchObject({ role: 'admin', name: 'New Admin', mobile: '7016069040', mustChangePassword: true });
  expect(admin).not.toHaveProperty('passwordHash');
  expect(await audits('admin.created')).toEqual([expect.objectContaining({ actorType: 'system', entityId: admin.id })]);

  const res = await signIn('7016069040', 'Temp2026pass');
  expect(res.status).toBe(200);
  expect(res.body.data.user).toMatchObject({ role: 'admin', mustChangePassword: true });
});

it('create: refuses a taken mobile, a weak password and bad input', async () => {
  await createAdmin({ name: 'First Admin', mobile: '7016069040', password: 'Temp2026pass' });
  await expect(createAdmin({ name: 'Second', mobile: '7016069040', password: 'Temp2026pass' })).rejects.toThrow('already registered');
  await expect(createAdmin({ name: 'Weak', mobile: '7016069041', password: 'short' })).rejects.toThrow('password');
  await expect(createAdmin({ mobile: '12345', password: 'Temp2026pass' })).rejects.toThrow(/name|mobile/);
  expect(await db.User.count({ where: { role: 'admin' } })).toBe(1);
});

it('reset: new temporary password, old tokens revoked, lockout cleared; admins only', async () => {
  const created = await createAdmin({ name: 'Admin', mobile: '7016069040', password: 'Temp2026pass' });
  const user = await db.User.findByPk(created.id);
  await user.update({ failedLoginCount: 5, lockedUntil: new Date(Date.now() + 600000) });
  const oldHeaders = bearer(user);

  expect(await resetAdmin({ mobile: '7016069040', password: 'Fresh2026pass' })).toMatchObject({ mustChangePassword: true });
  expect((await api().get('/api/v1/auth/me').set(oldHeaders)).status).toBe(401);
  expect((await signIn('7016069040', 'Temp2026pass')).status).toBe(401);
  expect((await signIn('7016069040', 'Fresh2026pass')).status).toBe(200);
  expect(await audits('user.password_reset')).toEqual([expect.objectContaining({ actorType: 'system', entityId: created.id })]);

  await db.User.create({ role: 'worker', name: 'A Worker', mobile: '9111111111', passwordHash: 'x'.repeat(60) });
  await expect(resetAdmin({ mobile: '9111111111', password: 'Fresh2026pass' })).rejects.toThrow('No admin with mobile');
  await expect(resetAdmin({ mobile: '7016069040', password: 'weak' })).rejects.toThrow('password');
});

it('deactivate / activate: signs the admin out, never switches off the last active admin', async () => {
  const a = await createAdmin({ name: 'Admin A', mobile: '7016069040', password: 'Temp2026pass' });
  await expect(setAdminStatus({ mobile: '7016069040' }, 'inactive')).rejects.toThrow('last active admin');

  await createAdmin({ name: 'Admin B', mobile: '7016069041', password: 'Temp2026pass' });
  const headers = bearer(await db.User.findByPk(a.id));
  expect(await setAdminStatus({ mobile: '7016069040' }, 'inactive')).toMatchObject({ status: 'inactive' });
  expect((await api().get('/api/v1/auth/me').set(headers)).status).toBe(401);
  await expect(setAdminStatus({ mobile: '7016069040' }, 'inactive')).rejects.toThrow('already inactive');
  await expect(setAdminStatus({ mobile: '7016069041' }, 'inactive')).rejects.toThrow('last active admin');

  expect(await setAdminStatus({ mobile: '7016069040' }, 'active')).toMatchObject({ status: 'active' });
  expect(await audits('admin.updated')).toHaveLength(2);
});

it('two deactivations at once never leave zero active admins', async () => {
  await createAdmin({ name: 'Admin A', mobile: '7016069040', password: 'Temp2026pass' });
  await createAdmin({ name: 'Admin B', mobile: '7016069041', password: 'Temp2026pass' });
  const results = await Promise.allSettled([setAdminStatus({ mobile: '7016069040' }, 'inactive'), setAdminStatus({ mobile: '7016069041' }, 'inactive')]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await db.User.count({ where: { role: 'admin', status: 'active' } })).toBe(1);
});
