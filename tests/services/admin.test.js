// Direct tests for the Phase 3 services and helpers: the edges the API tests cannot easily reach.
const fs = require('fs');
const { Op } = require('sequelize');
const { db, resetDb } = require('../helpers/db');
const { makeUser } = require('../helpers/api');
const fx = require('../helpers/fixtures');
const audit = require('../../src/services/audit');
const accounts = require('../../src/services/accounts');
const customers = require('../../src/services/customers');
const users = require('../../src/services/users');
const workers = require('../../src/services/workers');
const storage = require('../../src/services/storage');
const { order, userSearch } = require('../../src/utils/list');
const { uploadDir } = require('../../src/config/storage');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const files = () => (fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir).filter((f) => f !== '.gitkeep') : []);

let ctx;
beforeEach(async () => {
  await resetDb();
  jest.restoreAllMocks();
  const admin = await makeUser('admin');
  ctx = { actor: { type: 'admin', id: admin.id }, requestId: 'svc-test' };
});

describe('list helpers', () => {
  it('builds order clauses, mapping API fields to columns', () => {
    expect(order('-createdAt')).toEqual([['createdAt', 'DESC']]);
    expect(order('name')).toEqual([['name', 'ASC']]);
    expect(order('-balance', { balance: ['a', 'b'] })).toEqual([['a', 'b', 'DESC']]);
  });

  it('escapes LIKE wildcards in search text', () => {
    const [byName, byMobile] = userSearch('50%_off\\')[Op.or];
    expect(byName.name[Op.iLike]).toBe('%50\\%\\_off\\\\%');
    expect(byMobile.mobile[Op.like]).toBe('50\\%\\_off\\\\%');
    expect(userSearch(undefined)).toBeUndefined();
  });
});

describe('storage service', () => {
  it('saves, reads and removes files by key', async () => {
    const { key } = await storage.save(PNG, 'png');
    expect(await storage.read(key)).toEqual({ buffer: PNG, contentType: 'image/png' });
    await storage.remove(key);
    expect(files()).not.toContain(key);
    await expect(storage.remove(null)).resolves.toBeUndefined();
  });

  it('refuses keys that could reach outside the upload folder', async () => {
    await expect(storage.read('../.env')).rejects.toThrow(/Invalid storage key/);
    await expect(storage.remove('../../package.json')).rejects.toThrow(/Invalid storage key/);
  });
});

describe('accounts service', () => {
  it('removes the new QR file and keeps the old one when the database change fails', async () => {
    const acc = await fx.account();
    await accounts.setQr(acc.id, { buffer: PNG, ext: 'png' }, ctx);
    const oldKey = (await acc.reload()).qrKey;
    const before = files();

    jest.spyOn(audit, 'record').mockRejectedValueOnce(new Error('audit down'));
    await expect(accounts.setQr(acc.id, { buffer: PNG, ext: 'png' }, ctx)).rejects.toThrow('audit down');

    expect(files()).toEqual(before);
    expect((await acc.reload()).qrKey).toBe(oldKey);
    await storage.remove(oldKey);
  });

  it('rolls back a balance change when its audit row cannot be written', async () => {
    const acc = await fx.account({ balancePaise: 500 });
    jest.spyOn(audit, 'record').mockRejectedValueOnce(new Error('audit down'));
    await expect(accounts.update(acc.id, { balance: 99, reason: 'test' }, ctx)).rejects.toThrow('audit down');
    expect((await acc.reload()).balancePaise).toBe(500);
  });
});

describe('customers service', () => {
  it('rolls back a new card when its audit row cannot be written', async () => {
    const cust = await makeUser('customer');
    jest.spyOn(audit, 'record').mockRejectedValueOnce(new Error('audit down'));
    await expect(customers.addCard(cust.id, { name: 'HDFC', last4: '1234', chargePercent: 1 }, ctx)).rejects.toThrow('audit down');
    expect(await db.Card.count()).toBe(0);
  });

  it('updateCard returns 409 CARD_EXISTS when renaming onto another card', async () => {
    const cust = await makeUser('customer');
    await fx.card(cust.id, { name: 'A Card', last4: '1111' });
    const other = await fx.card(cust.id, { name: 'B Card', last4: '1111' });
    await expect(customers.updateCard(other.id, { name: 'A Card' }, ctx)).rejects.toMatchObject({ code: 'CARD_EXISTS' });
  });
});

describe('users service: updateUser', () => {
  it('does not raise token_version for edits or for an already inactive user', async () => {
    const worker = await makeUser('worker', { status: 'inactive', tokenVersion: 4 });
    await users.updateUser('worker', worker.id, { name: 'Still Off' }, ctx);
    await users.updateUser('worker', worker.id, { status: 'inactive' }, ctx);
    expect((await worker.reload()).tokenVersion).toBe(4);
  });

  it('two simultaneous deactivations of one worker both succeed but revoke tokens once', async () => {
    const worker = await makeUser('worker');
    await Promise.all([1, 2].map(() => users.updateUser('worker', worker.id, { status: 'inactive' }, ctx)));
    expect((await worker.reload()).tokenVersion).toBe(1);
  });
});

describe('workers service', () => {
  it('report: 404 for an unknown worker', async () => {
    await expect(workers.report('00000000-0000-4000-8000-000000000999', { from: '2026-11-01', to: '2026-11-30' }))
      .rejects.toMatchObject({ status: 404 });
  });
});
