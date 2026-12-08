// Concurrency: the row lock and the assign advisory lock under real parallel transactions.
const { db, resetDb } = require('../helpers/db');
const fx = require('../helpers/fixtures');
const billCycle = require('../../src/services/billCycle');
const users = require('../../src/services/users');

let admin, customerUser, card;
const ctxOf = (u) => ({ actor: { type: u.role, id: u.id }, requestId: null });

beforeEach(async () => {
  await resetDb();
  admin = await fx.user('admin');
  const cust = await fx.customer();
  customerUser = await db.User.findByPk(cust.userId);
  card = await fx.card(cust.userId);
});

const waiting = () => fx.bill({ customerId: card.customerId, cardId: card.id, createdBy: admin.id });

it('two bills approved at the same moment go to two different workers', async () => {
  const w1 = await fx.user('worker');
  const w2 = await fx.user('worker');
  const [a, b] = await Promise.all([waiting(), waiting()]);

  const results = await Promise.all([a, b].map((bill) => billCycle.approve(customerUser.id, bill.id, ctxOf(customerUser))));
  expect(results.map((r) => r.workerId).sort()).toEqual([w1.id, w2.id].sort());
});

it('a double tap on approve (two keys) approves once; the other gets INVALID_STATE', async () => {
  await fx.user('worker');
  const bill = await waiting();
  const results = await Promise.allSettled([1, 2].map(() => billCycle.approve(customerUser.id, bill.id, ctxOf(customerUser))));

  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected').reason).toMatchObject({ status: 409, code: 'INVALID_STATE' });
  expect(await db.BillStatusHistory.count({ where: { billId: bill.id } })).toBe(1);
});

it('approve and decline racing: exactly one wins', async () => {
  const bill = await waiting();
  const results = await Promise.allSettled([
    billCycle.approve(customerUser.id, bill.id, ctxOf(customerUser)),
    billCycle.decline(customerUser.id, bill.id, 'Changed my mind', ctxOf(customerUser)),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
});

it('a worker being deactivated is never picked by a parallel auto-assign', async () => {
  const worker = await fx.user('worker');
  const bill = await waiting();
  const [assigned, deactivated] = await Promise.allSettled([
    billCycle.approve(customerUser.id, bill.id, ctxOf(customerUser)),
    users.updateUser('worker', worker.id, { status: 'inactive' }, ctxOf(admin)),
  ]);
  // Either the assign ran first (deactivation then refused: open task) or the deactivation did (bill unassigned).
  if (deactivated.status === 'fulfilled') expect(assigned.value.workerId).toBeNull();
  else expect(deactivated.reason.code).toBe('WORKER_HAS_OPEN_TASKS');
});
