const { db, resetDb } = require('../helpers/db');
const { makeUser, bearer, api, newKey, auditRows } = require('../helpers/api');
const fx = require('../helpers/fixtures');

let admin, customer, other;
beforeEach(async () => {
  await resetDb();
  admin = await makeUser('admin');
  customer = await makeUser('customer', { name: 'Ramesh Patel' });
  other = await makeUser('customer', { name: 'Other' });
});

const call = (method, path, body, as = customer) => {
  const req = api()[method](`/api/v1${path}`).set(bearer(as)).set('Idempotency-Key', newKey());
  return body === undefined ? req : req.send(body);
};
const adminNotes = () => db.Notification.findAll({ where: { userId: admin.id } });

describe('POST /customer/cards', () => {
  it('adds an active card at 1.5%, audits it and tells the admins', async () => {
    const res = await call('post', '/customer/cards', { name: 'SBI SimplyClick', last4: '1234' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'SBI SimplyClick', last4: '1234', status: 'active', customerId: customer.id });
    expect((await db.Card.findByPk(res.body.data.id)).chargeRateBps).toBe(150);
    expect(await auditRows({ action: 'card.created', entityId: res.body.data.id })).toHaveLength(1);
    expect(await adminNotes()).toEqual([expect.objectContaining({ type: 'card.added_by_customer', data: { screen: 'admin.customer', customerId: customer.id } })]);
  });

  it('lets a bill be added on it straight away, with the 1.5% charge and fee, and tells the admins', async () => {
    const card = (await call('post', '/customer/cards', { name: 'SBI SimplyClick', last4: '1234' })).body.data;
    const bill = await call('post', '/customer/bills', { cardId: card.id, amount: 10000, bankDueDate: '2026-12-28' });
    expect(bill.status).toBe(201);
    expect(bill.body.data).toMatchObject({ status: 'with_worker', chargePaise: 15000, feePaise: 1000, totalPaise: 1016000 });
    expect((await adminNotes()).map((n) => n.type).sort()).toEqual(['bill.added_by_customer', 'bill.unassigned', 'card.added_by_customer']) // no workers in this test;
  });

  it.each([[{ name: 'SBI', last4: '12a4' }], [{ last4: '1234' }], [{ name: 'SBI', last4: '1234', chargePercent: 0 }]])('rejects %j', async (body) => {
    expect((await call('post', '/customer/cards', body)).status).toBe(400);
  });

  it('rejects a duplicate card', async () => {
    await call('post', '/customer/cards', { name: 'SBI', last4: '1234' });
    expect((await call('post', '/customer/cards', { name: 'SBI', last4: '1234' })).status).toBe(409);
  });
});

describe('POST /customer/cards/:id/deactivate', () => {
  it('deactivates own card, blocks new bills on it and tells the admins', async () => {
    const card = await fx.card(customer.id);
    const res = await call('post', `/customer/cards/${card.id}/deactivate`, {});
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('inactive');
    expect(await adminNotes()).toEqual([expect.objectContaining({ type: 'card.deactivated_by_customer' })]);
    const bill = await call('post', '/customer/bills', { cardId: card.id, amount: 100, bankDueDate: '2026-12-28' });
    expect(bill.body.error.code).toBe('INVALID_STATE');
    expect((await call('post', `/customer/cards/${card.id}/deactivate`, {})).status).toBe(409);
  });

  it("is a 404 for another customer's card", async () => {
    const card = await fx.card(other.id);
    expect((await call('post', `/customer/cards/${card.id}/deactivate`, {})).status).toBe(404);
  });
});
