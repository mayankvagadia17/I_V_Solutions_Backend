const { db, resetDb } = require('../helpers/db');
const { makeUser, bearer, api, newKey, auditRows } = require('../helpers/api');
const fx = require('../helpers/fixtures');

let admin, worker, other, customer;
beforeEach(async () => {
  await resetDb();
  admin = await makeUser('admin');
  worker = await makeUser('worker', { name: 'Imran Shaikh' });
  other = await makeUser('worker', { name: 'Suresh' });
  customer = await makeUser('customer', { name: 'Ramesh Patel' });
});

const call = (method, path, body, { as = worker, key = newKey() } = {}) => {
  const req = api()[method](`/api/v1${path}`).set(bearer(as));
  if (key) req.set('Idempotency-Key', key);
  return body === undefined ? req : req.send(body);
};
const holder = { holderName: 'Sunita Patel', holderMobile: '9123456780' };
const notes = (userId) => db.Notification.findAll({ where: { userId } });

describe('GET /worker/customers', () => {
  it('lists active customers with their active cards only, searchable by name or mobile', async () => {
    const card = await fx.card(customer.id);
    await (await fx.card(customer.id, { name: 'Old Card', last4: '0001' })).update({ status: 'inactive' });
    await makeUser('customer', { name: 'Gone', status: 'inactive' });

    const res = await call('get', '/worker/customers', undefined, { key: null });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ id: customer.id, name: 'Ramesh Patel', mobile: customer.mobile, walletBalancePaise: 0, walletBalance: '₹0.00', cards: [expect.objectContaining({ id: card.id, status: 'active' })] }]);
    expect((await call('get', '/worker/customers?search=rame', undefined, { key: null })).body.data).toHaveLength(1);
    expect((await call('get', '/worker/customers?search=zzz', undefined, { key: null })).body.data).toHaveLength(0);
  });

  it('is workers only', async () => {
    expect((await call('get', '/worker/customers', undefined, { as: customer, key: null })).status).toBe(403);
  });
});

describe('POST /worker/bills', () => {
  it('adds a bill on a saved card that waits for the customer: approve assigns it; admins told, customer asked', async () => {
    const card = await fx.card(customer.id); // 1.5%
    await db.Bill.create({ customerId: customer.id, cardId: card.id, createdBy: admin.id, workerId: worker.id, taskStatus: 'to_pay', status: 'with_worker', amountPaise: 100, chargeRateBps: 150, chargePaise: 2, totalPaise: 102, bankDueDate: '2026-12-20', repayDueDate: '2026-12-20' });

    const res = await call('post', '/worker/bills', { customerId: customer.id, cardId: card.id, amount: 10000, bankDueDate: '2026-12-28' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'waiting_for_approval', customerId: customer.id, workerId: null, totalPaise: 1016000 });
    const id = res.body.data.id;
    expect(await auditRows({ action: 'bill.created', entityId: id })).toEqual([expect.objectContaining({ actorType: 'worker', actorId: worker.id })]);
    expect((await notes(admin.id)).map((n) => n.type)).toEqual(['bill.added_by_worker']);
    expect(await notes(customer.id)).toEqual([expect.objectContaining({ type: 'bill.waiting_approval', data: { screen: 'customer.bill', billId: id } })]);

    // the customer approves: the adding worker already has an open task, so it goes to the other one
    const approved = await call('post', `/customer/bills/${id}/approve`, undefined, { as: customer });
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ status: 'with_worker', workerId: other.id });
  });

  it('a declined worker bill tells the admins and is never assigned', async () => {
    const card = await fx.card(customer.id);
    const { id } = (await call('post', '/worker/bills', { customerId: customer.id, cardId: card.id, amount: 500, bankDueDate: '2026-12-28' })).body.data;
    const declined = await call('post', `/customer/bills/${id}/decline`, { reason: 'Not my bill amount' }, { as: customer });
    expect(declined.body.data).toMatchObject({ status: 'declined', workerId: null });
    expect((await notes(admin.id)).map((n) => n.type).sort()).toEqual(['bill.added_by_worker', 'bill.declined']);
  });

  it('adds a bill with a new card typed in: card created at 1.5% for the customer', async () => {
    const res = await call('post', '/worker/bills', { customerId: customer.id, card: { name: 'Axis Ace', last4: '5566', ...holder }, amount: 10000, bankDueDate: '2026-12-28' });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('waiting_for_approval');
    const card = await db.Card.findByPk(res.body.data.cardId);
    expect(card).toMatchObject({ customerId: customer.id, chargeRateBps: 150, ...holder });
    expect((await notes(admin.id)).map((n) => n.type)).toEqual(expect.arrayContaining(['card.added_by_worker', 'bill.added_by_worker']));
  });

  it("refuses another customer's card, an unknown or inactive customer, and a missing key", async () => {
    const someone = await makeUser('customer');
    const theirCard = await fx.card(someone.id);
    const body = { customerId: customer.id, cardId: theirCard.id, amount: 100, bankDueDate: '2026-12-28' };
    expect((await call('post', '/worker/bills', body)).status).toBe(404);
    expect((await call('post', '/worker/bills', { ...body, customerId: worker.id })).status).toBe(404);
    await someone.update({ status: 'inactive' });
    expect((await call('post', '/worker/bills', { ...body, customerId: someone.id })).body.error.code).toBe('INVALID_STATE');
    expect((await call('post', '/worker/bills', body, { key: null })).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it.each([[{ amount: 100, bankDueDate: '2026-12-28' }], [{ cardId: '00000000-0000-4000-8000-000000000001', amount: 100, bankDueDate: '2026-12-28' }]])('rejects %j', async (body) => {
    expect((await call('post', '/worker/bills', body)).status).toBe(400);
  });
});

describe('worker accounts', () => {
  it('lists active accounts with balances; detail shows the ledger without the QR link; CSV export', async () => {
    const acc = await fx.account({ balancePaise: 500000, qrKey: '00000000-0000-4000-8000-000000000009.png' });
    const card = await fx.card(customer.id);
    const bill = await fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id });
    await fx.proof({ billId: bill.id, workerId: other.id, accountId: acc.id });

    const list = await call('get', '/worker/accounts', undefined, { key: null });
    expect(list.body.data).toEqual([expect.objectContaining({ id: acc.id, balancePaise: 500000 })]);

    const detail = await call('get', `/worker/accounts/${acc.id}`, undefined, { key: null });
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({ id: acc.id, balancePaise: 500000, qrUrl: null, recentTransactions: [expect.objectContaining({ direction: 'out', amountPaise: 4523000 })] });

    const csv = await call('get', `/worker/accounts/${acc.id}/transactions/export?period=all`, undefined, { key: null });
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('Card bill paid');
    expect((await call('get', `/worker/accounts/${acc.id}/transactions/export?period=year`, undefined, { key: null })).status).toBe(400);
    expect((await call('get', '/worker/accounts/00000000-0000-4000-8000-000000000001', undefined, { key: null })).status).toBe(404);
  });

  it('cannot change accounts', async () => {
    const acc = await fx.account();
    expect((await call('patch', `/worker/accounts/${acc.id}`, { balance: 1 })).status).toBe(404);
    expect((await call('patch', `/admin/accounts/${acc.id}`, { balance: 1, reason: 'x' })).status).toBe(403);
  });
});
