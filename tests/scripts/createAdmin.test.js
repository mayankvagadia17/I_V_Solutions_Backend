const { db, resetDb } = require('../helpers/db');
const { api } = require('../helpers/api');
const { createAdmin } = require('../../scripts/create-admin');

beforeEach(resetDb);

it('creates an admin who must change the temporary password, audited as system', async () => {
  const admin = await createAdmin({ name: 'New Admin', mobile: '7016069040', password: 'Temp2026pass' });
  expect(admin).toMatchObject({ role: 'admin', name: 'New Admin', mobile: '7016069040', mustChangePassword: true });
  expect(admin).not.toHaveProperty('passwordHash');
  expect(await db.AuditLog.findAll({ where: { action: 'admin.created' } })).toEqual([expect.objectContaining({ actorType: 'system', entityId: admin.id })]);

  const res = await api().post('/api/v1/auth/sign-in').send({ mobile: '7016069040', password: 'Temp2026pass' });
  expect(res.status).toBe(200);
  expect(res.body.data.user).toMatchObject({ role: 'admin', mustChangePassword: true });
});

it('refuses a taken mobile, a weak password and bad input', async () => {
  await createAdmin({ name: 'First Admin', mobile: '7016069040', password: 'Temp2026pass' });
  await expect(createAdmin({ name: 'Second', mobile: '7016069040', password: 'Temp2026pass' })).rejects.toThrow('already registered');
  await expect(createAdmin({ name: 'Weak', mobile: '7016069041', password: 'short' })).rejects.toThrow('password');
  await expect(createAdmin({ mobile: '12345', password: 'Temp2026pass' })).rejects.toThrow(/name.*mobile|mobile/);
  expect(await db.User.count({ where: { role: 'admin' } })).toBe(1);
});
