// Push notifications with a fake Firebase: what is sent, when, and how bad tokens are cleaned up.
const { db, resetDb } = require('../helpers/db');
const { makeUser, bearer, api, newKey } = require('../helpers/api');
const fx = require('../helpers/fixtures');
const firebase = require('../../src/config/firebase');
const push = require('../../src/services/notification/push');
const { notify } = require('../../src/services/notification');

let fake, admin, customer, worker, card;

const ok = (tokens) => ({ successCount: tokens.length, failureCount: 0, responses: tokens.map(() => ({ success: true })) });

beforeEach(async () => {
  await resetDb();
  fake = { sendEachForMulticast: jest.fn(async ({ tokens }) => ok(tokens)) };
  jest.spyOn(firebase, 'getMessaging').mockReturnValue(fake);
  admin = await makeUser('admin');
  customer = await makeUser('customer');
  worker = await makeUser('worker', { name: 'Sunil Yadav' });
  card = await fx.card(customer.id);
});
afterEach(() => jest.restoreAllMocks());

const device = (user, token, platform = 'android') => db.DeviceToken.create({ userId: user.id, token, platform });
const sentTo = () => fake.sendEachForMulticast.mock.calls.map(([m]) => m);

it('a customer approving a bill pushes "New bill to pay" to the worker and "Bill assigned" to the admin, after commit', async () => {
  await device(worker, 'worker-phone');
  await device(admin, 'admin-phone', 'ios');
  const bill = await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id });

  const res = await api().post(`/api/v1/customer/bills/${bill.id}/approve`).set(bearer(customer)).set('Idempotency-Key', newKey());
  expect(res.status).toBe(200);
  await push.settled();

  const msgs = sentTo();
  expect(msgs).toHaveLength(2);
  const toWorker = msgs.find((m) => m.tokens[0] === 'worker-phone');
  expect(toWorker).toMatchObject({
    notification: { title: 'New bill to pay', body: 'HDFC Millennia ••4821' },
    data: { type: 'task.assigned', screen: 'worker.task', billId: bill.id },
    android: { priority: 'high' },
  });
  expect(typeof toWorker.data.notificationId).toBe('string');
  expect(msgs.find((m) => m.tokens[0] === 'admin-phone').notification.title).toBe('Bill assigned to Sunil Yadav');
});

it('sends to every device of the user; removes tokens Firebase reports dead, keeps the others', async () => {
  await device(worker, 'good');
  await device(worker, 'uninstalled');
  await device(worker, 'flaky');
  fake.sendEachForMulticast.mockResolvedValue({
    successCount: 1,
    failureCount: 2,
    responses: [{ success: true }, { success: false, error: { code: 'messaging/registration-token-not-registered' } }, { success: false, error: { code: 'messaging/internal-error' } }],
  });

  const result = await db.sequelize.transaction(async (t) => {
    const rows = await db.Notification.bulkCreate([{ userId: worker.id, type: 'x', title: 'Hello' }], { transaction: t });
    return rows;
  }).then((rows) => push.send(rows));

  expect(sentTo()[0].tokens.sort()).toEqual(['flaky', 'good', 'uninstalled']);
  expect(result).toEqual({ sent: 1, failed: 2, removed: 1 });
  expect((await db.DeviceToken.findAll()).map((d) => d.token).sort()).toEqual(['flaky', 'good']);
});

it('sends nothing when the transaction rolls back (the alert row is gone too)', async () => {
  await device(worker, 'worker-phone');
  await expect(
    db.sequelize.transaction(async (t) => {
      await notify(worker.id, { type: 'x', title: 'Never' }, t);
      throw new Error('boom');
    })
  ).rejects.toThrow('boom');
  await push.settled();
  expect(fake.sendEachForMulticast).not.toHaveBeenCalled();
  expect(await db.Notification.count()).toBe(0);
});

it('never fails the request when Firebase is down; the alert is still saved', async () => {
  await device(customer, 'customer-phone');
  fake.sendEachForMulticast.mockRejectedValue(Object.assign(new Error('unavailable'), { code: 'app/network-error' }));
  const res = await api().post(`/api/v1/admin/cards/${card.id}/bills`).set(bearer(admin)).set('Idempotency-Key', newKey()).send({ amount: 100, bankDueDate: '2026-12-20' });
  expect(res.status).toBe(201);
  await push.settled();
  expect(fake.sendEachForMulticast).toHaveBeenCalledTimes(1);
  const rows = await db.Notification.findAll({ where: { userId: customer.id } });
  expect(rows).toHaveLength(1);
  expect(await db.DeviceToken.count()).toBe(1); // an outage is not a dead token
  expect(await push.send(rows)).toMatchObject({ sent: 0, error: 'unavailable' }); // swallowed, never thrown
});

it('skips users without devices and deactivated users; does nothing without Firebase', async () => {
  await device(worker, 'worker-phone');
  await worker.update({ status: 'inactive' });
  const rows = await db.Notification.bulkCreate([{ userId: worker.id, type: 'x', title: 'Hi' }, { userId: customer.id, type: 'x', title: 'Hi' }]);
  expect(await push.send(rows)).toEqual({ sent: 0, failed: 0, removed: 0 });
  expect(fake.sendEachForMulticast).not.toHaveBeenCalled();

  firebase.getMessaging.mockReturnValue(null);
  await worker.update({ status: 'active' });
  expect(await push.send(rows)).toEqual({ sent: 0, failed: 0, removed: 0 });
  expect(fake.sendEachForMulticast).not.toHaveBeenCalled();
});

it('data values are strings and empty bodies are left out', async () => {
  await device(worker, 'w');
  const [n] = await db.Notification.bulkCreate([{ userId: worker.id, type: 'proof.approved', title: 'Proof verified', body: '', data: { screen: 'worker.history', count: 3, none: null } }]);
  await push.send([n]);
  expect(sentTo()[0]).toMatchObject({ notification: { title: 'Proof verified' }, data: { screen: 'worker.history', count: '3', type: 'proof.approved', notificationId: n.id } });
  expect(sentTo()[0].notification).not.toHaveProperty('body');
  expect(sentTo()[0].data).not.toHaveProperty('none');
});

describe('Firebase setup', () => {
  afterEach(() => {
    delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  });
  const fresh = () => {
    let mod;
    jest.isolateModules(() => {
      mod = require('../../src/config/firebase');
    });
    return mod;
  };

  it('is off without a credentials path, and off (not crashing) with a broken one', () => {
    jest.restoreAllMocks();
    expect(fresh().getMessaging()).toBeNull();
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH = '/nonexistent/service-account.json';
    const broken = fresh();
    expect(broken.getMessaging()).toBeNull();
    expect(broken.getMessaging()).toBeNull(); // tried once, not on every push
  });
});
