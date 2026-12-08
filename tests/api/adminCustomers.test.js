const { db, resetDb } = require('../helpers/db');
const { makeUser, bearer, api, newKey, auditRows } = require('../helpers/api');
const fx = require('../helpers/fixtures');

let admin;
beforeEach(async () => {
  await resetDb();
  admin = await makeUser('admin');
});

const call = (method, path, body, { as = admin, key } = {}) => {
  const req = api()[method](`/api/v1/admin${path}`).set(bearer(as));
  if (key) req.set('Idempotency-Key', key);
  return body === undefined ? req : req.send(body);
};

describe('GET /admin/customers', () => {
  it('lists customers with what they owe, newest first, in the standard list shape', async () => {
    const a = await makeUser('customer', { name: 'Ramesh Patel' });
    const b = await makeUser('customer', { name: 'Anita Desai' });
    await db.Customer.update({ walletBalancePaise: 4590800 }, { where: { userId: b.id } });
    await makeUser('worker'); // not a customer

    const res = await call('get', '/customers');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 20, total: 2 });
    expect(res.body.data.map((c) => c.id)).toEqual([b.id, a.id]);
    expect(res.body.data[0]).toMatchObject({ name: 'Anita Desai', walletBalancePaise: 4590800, walletBalance: '₹45,908.00', status: 'active' });
    expect(res.body.data[0]).not.toHaveProperty('passwordHash');
  });

  it('filters by status and searches name or mobile start, treating % as text', async () => {
    await makeUser('customer', { name: 'Ramesh Patel', mobile: '9988776655' });
    await makeUser('customer', { name: 'Anita Desai', mobile: '9988776644', status: 'inactive' });

    expect((await call('get', '/customers?search=rames')).body.data.map((c) => c.name)).toEqual(['Ramesh Patel']);
    expect((await call('get', '/customers?search=998877664')).body.data.map((c) => c.name)).toEqual(['Anita Desai']);
    expect((await call('get', '/customers?status=inactive')).body.total).toBe(1);
    expect((await call('get', '/customers?search=%25')).body.total).toBe(0);
  });

  it('sorts by a whitelisted field and pages', async () => {
    for (const name of ['Cc', 'Aa', 'Bb']) await makeUser('customer', { name });
    const res = await call('get', '/customers?sort=name&page=2&pageSize=2');
    expect(res.body).toMatchObject({ page: 2, pageSize: 2, total: 3 });
    expect(res.body.data.map((c) => c.name)).toEqual(['Cc']);
  });

  it.each([['pageSize=101'], ['sort=passwordHash'], ['role=admin'], ['page=0'], ['page=10001']])('rejects ?%s', async (q) => {
    const res = await call('get', `/customers?${q}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('is admin only', async () => {
    expect((await call('get', '/customers', undefined, { as: await makeUser('customer') })).status).toBe(403);
    expect((await call('get', '/customers', undefined, { as: await makeUser('worker') })).status).toBe(403);
    expect((await api().get('/api/v1/admin/customers')).status).toBe(401);
  });
});

describe('GET /admin/customers/:id', () => {
  it('returns the customer with cards, recent bills and wallet', async () => {
    const cust = await makeUser('customer');
    await db.Customer.update({ walletBalancePaise: 100 }, { where: { userId: cust.id } });
    const card = await fx.card(cust.id);
    await fx.bill({ customerId: cust.id, cardId: card.id, createdBy: admin.id });

    const res = await call('get', `/customers/${cust.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: cust.id, walletBalancePaise: 100, walletBalance: '₹1.00' });
    expect(res.body.data.cards).toEqual([expect.objectContaining({ id: card.id, last4: '4821', chargeRateBps: 150, chargePercent: 1.5 })]);
    expect(res.body.data.recentBills).toEqual([
      expect.objectContaining({ cardId: card.id, card: { name: 'HDFC Millennia', last4: '4821' }, amountPaise: 4523000, amount: '₹45,230.00', totalPaise: 4590800 }),
    ]);
  });

  it('returns 404 for a worker id, an unknown id; 400 for a bad id', async () => {
    const worker = await makeUser('worker');
    expect((await call('get', `/customers/${worker.id}`)).status).toBe(404);
    expect((await call('get', '/customers/00000000-0000-4000-8000-000000000999')).status).toBe(404);
    expect((await call('get', '/customers/123')).status).toBe(400);
  });
});

describe('PATCH /admin/customers/:id', () => {
  it('edits name and mobile with a before/after audit row', async () => {
    const cust = await makeUser('customer', { name: 'Ramesh Patel' });
    const res = await call('patch', `/customers/${cust.id}`, { name: 'Ramesh K. Patel', mobile: '9811111111' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'Ramesh K. Patel', mobile: '9811111111' });

    const [log] = await auditRows({ action: 'customer.updated', entityId: cust.id });
    expect(log.before).toMatchObject({ name: 'Ramesh Patel' });
    expect(log.after).toMatchObject({ name: 'Ramesh K. Patel', mobile: '9811111111' });
  });

  it('deactivates (never deletes): old tokens stop working, sign-in is refused, the row stays', async () => {
    const cust = await makeUser('customer');
    const headers = bearer(cust);
    expect((await call('patch', `/customers/${cust.id}`, { status: 'inactive' })).body.data.status).toBe('inactive');
    expect((await api().get('/api/v1/auth/me').set(headers)).status).toBe(401);
    expect(await db.User.count({ where: { id: cust.id } })).toBe(1);

    expect((await call('patch', `/customers/${cust.id}`, { status: 'active' })).body.data.status).toBe('active');
  });

  it('returns 409 MOBILE_TAKEN when the number belongs to someone else', async () => {
    const other = await makeUser('worker');
    const cust = await makeUser('customer');
    const res = await call('patch', `/customers/${cust.id}`, { mobile: other.mobile });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('MOBILE_TAKEN');
  });

  it.each([[{}], [{ role: 'admin' }], [{ walletBalancePaise: 0 }], [{ status: 'deleted' }]])('rejects %j', async (body) => {
    const cust = await makeUser('customer');
    expect((await call('patch', `/customers/${cust.id}`, body)).status).toBe(400);
  });

  it('cannot edit a worker through the customer route, and is admin only', async () => {
    const worker = await makeUser('worker');
    expect((await call('patch', `/customers/${worker.id}`, { name: 'Changed Name' })).status).toBe(404);
    const cust = await makeUser('customer');
    expect((await call('patch', `/customers/${cust.id}`, { name: 'Self Edit' }, { as: cust })).status).toBe(403);
  });

  it('replays a repeated request without a second audit row', async () => {
    const cust = await makeUser('customer');
    const key = newKey();
    const first = await call('patch', `/customers/${cust.id}`, { name: 'Once Only' }, { key });
    const repeat = await call('patch', `/customers/${cust.id}`, { name: 'Once Only' }, { key });
    expect(repeat.body).toEqual(first.body);
    expect(repeat.headers['idempotent-replayed']).toBe('true');
    expect(await auditRows({ action: 'customer.updated' })).toHaveLength(1);
  });
});

describe('cards', () => {
  const hdfc = { name: 'HDFC Millennia', last4: '4821', chargePercent: 1.75 };

  it('adds a card storing the percent as basis points, audited', async () => {
    const cust = await makeUser('customer');
    const res = await call('post', `/customers/${cust.id}/cards`, hdfc);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ customerId: cust.id, name: 'HDFC Millennia', last4: '4821', chargeRateBps: 175, chargePercent: 1.75, status: 'active' });
    expect(await auditRows({ action: 'card.created', entityId: res.body.data.id })).toHaveLength(1);
  });

  it.each([
    ['a full card number', { ...hdfc, last4: '4111111111114821' }],
    ['a CVV field', { ...hdfc, cvv: '123' }],
    ['3 decimals of percent', { ...hdfc, chargePercent: 1.755 }],
    ['over 100%', { ...hdfc, chargePercent: 100.01 }],
    ['letters in last4', { ...hdfc, last4: '48a1' }],
  ])('rejects %s', async (_, body) => {
    const cust = await makeUser('customer');
    const res = await call('post', `/customers/${cust.id}/cards`, body);
    expect(res.status).toBe(400);
    expect(await db.Card.count()).toBe(0);
  });

  it('refuses a duplicate card (409), an inactive customer (409) and a worker id (404)', async () => {
    const cust = await makeUser('customer');
    await call('post', `/customers/${cust.id}/cards`, hdfc);
    expect((await call('post', `/customers/${cust.id}/cards`, hdfc)).body.error.code).toBe('CARD_EXISTS');

    const inactive = await makeUser('customer', { status: 'inactive' });
    expect((await call('post', `/customers/${inactive.id}/cards`, hdfc)).body.error.code).toBe('INVALID_STATE');

    const worker = await makeUser('worker');
    expect((await call('post', `/customers/${worker.id}/cards`, hdfc)).status).toBe(404);
  });

  it('updates a card: new percent applies to new bills only, existing bills keep their rate', async () => {
    const cust = await makeUser('customer');
    const card = await fx.card(cust.id);
    const bill = await fx.bill({ customerId: cust.id, cardId: card.id, createdBy: admin.id });

    const res = await call('patch', `/cards/${card.id}`, { chargePercent: 2, status: 'inactive' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ chargeRateBps: 200, status: 'inactive' });
    expect((await bill.reload()).chargeRateBps).toBe(150);

    const [log] = await auditRows({ action: 'card.updated', entityId: card.id });
    expect(log.before).toMatchObject({ chargeRateBps: 150 });
    expect(log.after).toMatchObject({ chargeRateBps: 200 });
  });

  it('card routes: 404 unknown card, 400 empty or last4 change, 403 for a customer', async () => {
    const cust = await makeUser('customer');
    const card = await fx.card(cust.id);
    expect((await call('patch', '/cards/00000000-0000-4000-8000-000000000999', { name: 'New Name' })).status).toBe(404);
    expect((await call('patch', `/cards/${card.id}`, {})).status).toBe(400);
    expect((await call('patch', `/cards/${card.id}`, { last4: '0000' })).status).toBe(400);
    expect((await call('patch', `/cards/${card.id}`, { name: 'Mine Now' }, { as: cust })).status).toBe(403);
    expect((await call('post', `/customers/${cust.id}/cards`, hdfc, { as: cust })).status).toBe(403);
  });

  it('a repeated add-card request creates one card', async () => {
    const cust = await makeUser('customer');
    const key = newKey();
    const [a, b] = [await call('post', `/customers/${cust.id}/cards`, hdfc, { key }), await call('post', `/customers/${cust.id}/cards`, hdfc, { key })];
    expect(b.body).toEqual(a.body);
    expect(await db.Card.count()).toBe(1);
  });
});
