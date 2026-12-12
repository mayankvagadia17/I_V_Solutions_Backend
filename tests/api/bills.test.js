const { db, resetDb } = require('../helpers/db');
const { makeUser, bearer, api, newKey, auditRows } = require('../helpers/api');
const fx = require('../helpers/fixtures');

let admin, customer, card;
beforeEach(async () => {
  await resetDb();
  admin = await makeUser('admin');
  customer = await makeUser('customer', { name: 'Ramesh Patel' });
  card = await fx.card(customer.id); // HDFC Millennia ••4821, 1.5%
});

const call = (method, path, body, { as = admin, key = newKey() } = {}) => {
  const req = api()[method](`/api/v1${path}`).set(bearer(as));
  if (key) req.set('Idempotency-Key', key);
  return body === undefined ? req : req.send(body);
};
const waitingBill = (over) => fx.bill({ customerId: customer.id, cardId: card.id, createdBy: admin.id }, over);
const notes = (userId) => db.Notification.findAll({ where: { userId }, order: [['createdAt', 'ASC']] });
const historyOf = (billId) => db.BillStatusHistory.findAll({ where: { billId }, order: [['createdAt', 'ASC']] });
const first = { amount: 45230, bankDueDate: '2026-12-20' };

describe('POST /admin/cards/:id/bills (first bill)', () => {
  it('creates a bill waiting for approval with the card rate, charge rounded half up, and notifies the customer', async () => {
    const res = await call('post', `/admin/cards/${card.id}/bills`, first);
    expect(res.status).toBe(201);
    // 45,230 × 1.5% = 678.45 → ₹678, plus the ₹10 bill fee
    expect(res.body.data).toMatchObject({
      status: 'waiting_for_approval', customerId: customer.id, cardId: card.id, card: { name: 'HDFC Millennia', last4: '4821' },
      amountPaise: 4523000, chargeRateBps: 150, chargePaise: 67800, feePaise: 1000, fee: '₹10.00', totalPaise: 4591800, total: '₹45,918.00',
      bankDueDate: '2026-12-20', repayDueDate: '2026-12-20', workerId: null, taskStatus: null,
    });
    const id = res.body.data.id;
    expect((await historyOf(id)).map((h) => [h.fromStatus, h.toStatus, h.actorType])).toEqual([[null, 'waiting_for_approval', 'admin']]);
    expect(await auditRows({ action: 'bill.created', entityId: id })).toHaveLength(1);
    expect(await notes(customer.id)).toEqual([
      expect.objectContaining({ type: 'bill.waiting_approval', title: 'Bill waiting for your approval', data: { screen: 'customer.bill', billId: id } }),
    ]);
  });

  it('needs an idempotency key and replays a repeat without a second bill', async () => {
    const noKey = await call('post', `/admin/cards/${card.id}/bills`, first, { key: null });
    expect(noKey.status).toBe(400);
    expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const key = newKey();
    const a = await call('post', `/admin/cards/${card.id}/bills`, first, { key });
    const b = await call('post', `/admin/cards/${card.id}/bills`, first, { key });
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);
    expect(await db.Bill.count()).toBe(1);
  });

  it.each([
    [{ amount: 0, bankDueDate: '2026-12-20' }],
    [{ amount: 100.123, bankDueDate: '2026-12-20' }],
    [{ amount: 100, bankDueDate: '2026-02-30' }],
    [{ amount: 100 }],
    [{ ...first, chargePercent: 0 }],
  ])('rejects %j', async (body) => {
    const res = await call('post', `/admin/cards/${card.id}/bills`, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses an inactive card, an inactive customer, an unknown card and non-admins', async () => {
    await card.update({ status: 'inactive' });
    expect((await call('post', `/admin/cards/${card.id}/bills`, first)).body.error.code).toBe('INVALID_STATE');
    await card.update({ status: 'active' });
    await customer.update({ status: 'inactive' });
    expect((await call('post', `/admin/cards/${card.id}/bills`, first)).body.error.code).toBe('INVALID_STATE');
    expect((await call('post', '/admin/cards/00000000-0000-4000-8000-000000000999/bills', first)).status).toBe(404);
    expect((await call('post', `/admin/cards/${card.id}/bills`, first, { as: await makeUser('worker') })).status).toBe(403);
  });
});

describe('POST /customer/bills/:id/approve', () => {
  it('moves the bill to with_worker and assigns the worker with the fewest open tasks, notifying worker and admin', async () => {
    const busy = await makeUser('worker');
    const free = await makeUser('worker', { name: 'Sunil Yadav' });
    await waitingBill({ status: 'with_worker', workerId: busy.id, taskStatus: 'to_pay' });
    const bill = await waitingBill();

    const res = await call('post', `/customer/bills/${bill.id}/approve`, undefined, { as: customer });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'with_worker', workerId: free.id, worker: { id: free.id, name: 'Sunil Yadav' }, taskStatus: 'to_pay' });
    expect(res.body.data.approvedAt).toBeTruthy();
    expect(res.body.data.assignedAt).toBeTruthy();

    expect((await db.User.findByPk(free.id)).lastAssignedAt).toBeTruthy();
    expect((await historyOf(bill.id)).map((h) => [h.fromStatus, h.toStatus, h.actorType])).toEqual([['waiting_for_approval', 'with_worker', 'customer']]);
    expect((await auditRows({ entityId: bill.id })).map((a) => [a.action, a.actorType])).toEqual([['bill.approved', 'customer'], ['bill.assigned', 'system']]);
    expect(await notes(free.id)).toEqual([expect.objectContaining({ type: 'task.assigned', title: 'New bill to pay', body: 'HDFC Millennia ••4821' })]);
    expect(await notes(admin.id)).toEqual([expect.objectContaining({ type: 'bill.assigned', title: 'Bill assigned to Sunil Yadav' })]);
  });

  it('breaks a tie by the oldest last assignment (never assigned counts as oldest), skipping inactive workers', async () => {
    const recent = await makeUser('worker', { lastAssignedAt: new Date() });
    const older = await makeUser('worker', { lastAssignedAt: new Date(Date.now() - 86400000) });
    await makeUser('worker', { status: 'inactive' });
    const b1 = await waitingBill();
    expect((await call('post', `/customer/bills/${b1.id}/approve`, undefined, { as: customer })).body.data.workerId).toBe(older.id);

    const never = await makeUser('worker');
    await db.Bill.update({ taskStatus: 'verified' }, { where: { id: b1.id } }); // older is free again, but was just assigned
    const b2 = await waitingBill();
    expect((await call('post', `/customer/bills/${b2.id}/approve`, undefined, { as: customer })).body.data.workerId).toBe(never.id);
    const b3 = await waitingBill();
    expect((await call('post', `/customer/bills/${b3.id}/approve`, undefined, { as: customer })).body.data.workerId).toBe(recent.id);
  });

  it('with no active worker leaves the bill with_worker unassigned and alerts the admin', async () => {
    const bill = await waitingBill();
    const res = await call('post', `/customer/bills/${bill.id}/approve`, undefined, { as: customer });
    expect(res.body.data).toMatchObject({ status: 'with_worker', workerId: null, taskStatus: null });
    expect(await notes(admin.id)).toEqual([expect.objectContaining({ type: 'bill.unassigned', title: 'Bill waiting for a worker' })]);
    expect(await auditRows({ action: 'bill.assigned' })).toHaveLength(0);
  });

  it("returns 404 for another customer's bill and 409 when not waiting; replays a double tap with the same key", async () => {
    const other = await makeUser('customer');
    const bill = await waitingBill();
    expect((await call('post', `/customer/bills/${bill.id}/approve`, undefined, { as: other })).status).toBe(404);

    const key = newKey();
    const a = await call('post', `/customer/bills/${bill.id}/approve`, undefined, { as: customer, key });
    const b = await call('post', `/customer/bills/${bill.id}/approve`, undefined, { as: customer, key });
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);

    const again = await call('post', `/customer/bills/${bill.id}/approve`, undefined, { as: customer });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_STATE');
    expect(await auditRows({ action: 'bill.approved' })).toHaveLength(1);
  });

  it('is customer only, needs a key, and takes no body', async () => {
    const bill = await waitingBill();
    expect((await call('post', `/customer/bills/${bill.id}/approve`, undefined, { as: admin })).status).toBe(403);
    expect((await call('post', `/customer/bills/${bill.id}/approve`, undefined, { as: customer, key: null })).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await call('post', `/customer/bills/${bill.id}/approve`, { workerId: admin.id }, { as: customer })).status).toBe(400);
    expect((await call('post', '/customer/bills/nope/approve', undefined, { as: customer })).status).toBe(400);
  });
});

describe('POST /customer/bills/:id/decline', () => {
  it('declines with a reason, alerts the admin, and stops the cycle', async () => {
    const bill = await waitingBill();
    const reason = 'Amount is wrong, statement shows ₹42,180.00';
    const res = await call('post', `/customer/bills/${bill.id}/decline`, { reason }, { as: customer });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'declined', declineReason: reason, workerId: null });
    expect(await historyOf(bill.id)).toEqual([expect.objectContaining({ toStatus: 'declined', reason })]);
    expect(await auditRows({ action: 'bill.declined', entityId: bill.id })).toEqual([expect.objectContaining({ reason })]);
    expect(await notes(admin.id)).toEqual([expect.objectContaining({ type: 'bill.declined', body: `Ramesh Patel: ${reason}` })]);

    expect((await call('post', `/customer/bills/${bill.id}/approve`, undefined, { as: customer })).status).toBe(409);
  });

  it('replays a repeat with the same key and is customer only', async () => {
    const bill = await waitingBill();
    const key = newKey();
    const a = await call('post', `/customer/bills/${bill.id}/decline`, { reason: 'Wrong amount' }, { as: customer, key });
    const b = await call('post', `/customer/bills/${bill.id}/decline`, { reason: 'Wrong amount' }, { as: customer, key });
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);
    expect(await auditRows({ action: 'bill.declined' })).toHaveLength(1);
    expect((await call('post', `/customer/bills/${bill.id}/decline`, { reason: 'Wrong amount' }, { as: admin })).status).toBe(403);
    expect((await call('post', `/customer/bills/${bill.id}/decline`, { reason: 'Wrong amount' }, { as: await makeUser('worker') })).status).toBe(403);
  });

  it("needs a reason and refuses another customer's bill", async () => {
    const bill = await waitingBill();
    expect((await call('post', `/customer/bills/${bill.id}/decline`, {}, { as: customer })).status).toBe(400);
    expect((await call('post', `/customer/bills/${bill.id}/decline`, { reason: 'Not mine' }, { as: await makeUser('customer') })).status).toBe(404);
  });
});

describe('POST /customer/bills (monthly bill)', () => {
  const monthly = () => ({ cardId: card.id, amount: 38750.5, bankDueDate: '2027-01-18' });

  it('counts as approval and is auto-assigned in the same request', async () => {
    const worker = await makeUser('worker');
    const res = await call('post', '/customer/bills', monthly(), { as: customer });
    expect(res.status).toBe(201);
    // 38,750.50 × 1.5% = 581.2575 → ₹581
    expect(res.body.data).toMatchObject({ status: 'with_worker', workerId: worker.id, taskStatus: 'to_pay', amountPaise: 3875050, chargePaise: 58100, feePaise: 1000, totalPaise: 3934150 });
    const bill = await db.Bill.findByPk(res.body.data.id);
    expect(bill.createdBy).toBe(customer.id);
    expect((await historyOf(bill.id)).map((h) => [h.fromStatus, h.toStatus, h.actorType])).toEqual([[null, 'with_worker', 'customer']]);
    expect(await notes(worker.id)).toHaveLength(1);
    expect(await notes(customer.id)).toHaveLength(0);
  });

  it('allows several bills per card per month (decision 13) but one per idempotency key', async () => {
    await call('post', '/customer/bills', monthly(), { as: customer });
    const key = newKey();
    await call('post', '/customer/bills', monthly(), { as: customer, key });
    await call('post', '/customer/bills', monthly(), { as: customer, key });
    expect(await db.Bill.count()).toBe(2);
  });

  it("refuses another customer's card (404), an inactive card (409), bad input and other roles", async () => {
    const otherCard = await fx.card((await makeUser('customer')).id);
    expect((await call('post', '/customer/bills', { ...monthly(), cardId: otherCard.id }, { as: customer })).status).toBe(404);
    await card.update({ status: 'inactive' });
    expect((await call('post', '/customer/bills', monthly(), { as: customer })).body.error.code).toBe('INVALID_STATE');
    expect((await call('post', '/customer/bills', { ...monthly(), chargePercent: 0 }, { as: customer })).status).toBe(400);
    expect((await call('post', '/customer/bills', { ...monthly(), amount: -5 }, { as: customer })).status).toBe(400);
    expect((await call('post', '/customer/bills', monthly(), { as: await makeUser('worker') })).status).toBe(403);
  });
});

describe('PATCH /admin/bills/:id', () => {
  it('recalculates with the rate and fee the bill was created with; a waiting bill stays waiting', async () => {
    const bill = await waitingBill();
    await card.update({ chargeRateBps: 300 }); // a new card rate does not touch existing bills
    const res = await call('patch', `/admin/bills/${bill.id}`, { amount: 10000 });
    expect(res.body.data).toMatchObject({ status: 'waiting_for_approval', amountPaise: 1000000, chargeRateBps: 150, chargePaise: 15000, feePaise: 0, totalPaise: 1015000 }); // made before the fee: keeps 0
    expect(await auditRows({ action: 'bill.updated', entityId: bill.id })).toHaveLength(1);
    expect(await historyOf(bill.id)).toHaveLength(0);
  });

  it('a due-date change after approval keeps the worker; an amount change sends it back and cancels the task', async () => {
    const worker = await makeUser('worker');
    const bill = await waitingBill({ status: 'with_worker', workerId: worker.id, taskStatus: 'to_pay', approvedAt: new Date(), assignedAt: new Date() });

    const date = await call('patch', `/admin/bills/${bill.id}`, { bankDueDate: '2026-12-22' });
    expect(date.body.data).toMatchObject({ status: 'with_worker', workerId: worker.id, bankDueDate: '2026-12-22', repayDueDate: '2026-12-22' });
    expect(await notes(customer.id)).toHaveLength(0);

    const amount = await call('patch', `/admin/bills/${bill.id}`, { amount: 46100 });
    expect(amount.body.data).toMatchObject({ status: 'waiting_for_approval', workerId: null, taskStatus: null, approvedAt: null, assignedAt: null, amountPaise: 4610000 });
    expect(await historyOf(bill.id)).toEqual([expect.objectContaining({ fromStatus: 'with_worker', toStatus: 'waiting_for_approval', reason: 'amount changed' })]);
    expect(await notes(customer.id)).toEqual([expect.objectContaining({ type: 'bill.waiting_approval' })]);
  });

  it('replays a repeat with the same key without a second audit row', async () => {
    const bill = await waitingBill();
    const key = newKey();
    const a = await call('patch', `/admin/bills/${bill.id}`, { amount: 50000 }, { key });
    const b = await call('patch', `/admin/bills/${bill.id}`, { amount: 50000 }, { key });
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);
    expect(await auditRows({ action: 'bill.updated' })).toHaveLength(1);
    expect((await call('patch', `/admin/bills/${bill.id}`, { amount: 1 }, { as: await makeUser('worker') })).status).toBe(403);
  });

  it('any edit of a declined bill sends it back for approval', async () => {
    const bill = await waitingBill({ status: 'declined', declineReason: 'Wrong amount' });
    const res = await call('patch', `/admin/bills/${bill.id}`, { bankDueDate: '2026-12-25' });
    expect(res.body.data).toMatchObject({ status: 'waiting_for_approval', declineReason: null });
    expect(await notes(customer.id)).toHaveLength(1);
  });

  it('is blocked once proof is sent, ignores a no-op, and validates', async () => {
    const worker = await makeUser('worker');
    const sent = await waitingBill({ status: 'proof_to_review', workerId: worker.id, taskStatus: 'proof_sent' });
    expect((await call('patch', `/admin/bills/${sent.id}`, { amount: 1 })).body.error.code).toBe('INVALID_STATE');

    const bill = await waitingBill();
    expect((await call('patch', `/admin/bills/${bill.id}`, { amount: 45230, bankDueDate: '2026-12-20' })).status).toBe(200);
    expect(await auditRows({ action: 'bill.updated' })).toHaveLength(0);

    expect((await call('patch', `/admin/bills/${bill.id}`, {})).status).toBe(400);
    expect((await call('patch', `/admin/bills/${bill.id}`, { status: 'paid' })).status).toBe(400);
    expect((await call('patch', '/admin/bills/00000000-0000-4000-8000-000000000999', { amount: 1 })).status).toBe(404);
    expect((await call('patch', `/admin/bills/${bill.id}`, { amount: 1 }, { as: customer })).status).toBe(403);
  });
});

describe('PATCH /admin/bills/:id/worker', () => {
  it('moves the task to another worker at to_pay and tells both workers', async () => {
    const oldW = await makeUser('worker');
    const newW = await makeUser('worker');
    const bill = await waitingBill({ status: 'with_worker', workerId: oldW.id, taskStatus: 'rejected' });

    const res = await call('patch', `/admin/bills/${bill.id}/worker`, { workerId: newW.id });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'with_worker', workerId: newW.id, taskStatus: 'to_pay' });
    expect(await notes(oldW.id)).toEqual([expect.objectContaining({ type: 'task.reassigned', title: 'Task reassigned' })]);
    expect(await notes(newW.id)).toEqual([expect.objectContaining({ type: 'task.assigned', title: 'New bill to pay' })]);
    expect(await auditRows({ action: 'bill.worker_changed', entityId: bill.id })).toEqual([
      expect.objectContaining({ before: { workerId: oldW.id, taskStatus: 'rejected' }, after: { workerId: newW.id, taskStatus: 'to_pay' } }),
    ]);
    expect(await historyOf(bill.id)).toEqual([expect.objectContaining({ fromStatus: 'with_worker', toStatus: 'with_worker', reason: 'worker changed' })]);
  });

  it('replays a repeat with the same key and is admin only', async () => {
    const worker = await makeUser('worker');
    const bill = await waitingBill({ status: 'with_worker' });
    const key = newKey();
    const a = await call('patch', `/admin/bills/${bill.id}/worker`, { workerId: worker.id }, { key });
    const b = await call('patch', `/admin/bills/${bill.id}/worker`, { workerId: worker.id }, { key });
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);
    expect(await auditRows({ action: 'bill.worker_changed' })).toHaveLength(1);
    expect((await call('patch', `/admin/bills/${bill.id}/worker`, { workerId: worker.id }, { as: customer })).status).toBe(403);
    expect((await call('patch', `/admin/bills/${bill.id}/worker`, { workerId: worker.id }, { as: worker })).status).toBe(403);
  });

  it('assigns a bill left without a worker', async () => {
    const worker = await makeUser('worker');
    const bill = await waitingBill({ status: 'with_worker' });
    expect((await call('patch', `/admin/bills/${bill.id}/worker`, { workerId: worker.id })).body.data.workerId).toBe(worker.id);
  });

  it('refuses an inactive worker, a non-worker, the same worker, a bill not with a worker, and a missing key', async () => {
    const worker = await makeUser('worker');
    const bill = await waitingBill({ status: 'with_worker', workerId: worker.id, taskStatus: 'to_pay' });
    const inactive = await makeUser('worker', { status: 'inactive' });

    expect((await call('patch', `/admin/bills/${bill.id}/worker`, { workerId: inactive.id })).body.error.code).toBe('INVALID_STATE');
    expect((await call('patch', `/admin/bills/${bill.id}/worker`, { workerId: customer.id })).status).toBe(404);
    expect((await call('patch', `/admin/bills/${bill.id}/worker`, { workerId: worker.id })).body.error.code).toBe('INVALID_STATE');
    const waiting = await waitingBill();
    expect((await call('patch', `/admin/bills/${waiting.id}/worker`, { workerId: worker.id })).body.error.code).toBe('INVALID_STATE');
    expect((await call('patch', `/admin/bills/${bill.id}/worker`, { workerId: worker.id }, { key: null })).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await call('patch', `/admin/bills/${bill.id}/worker`, { workerId: 'x' })).status).toBe(400);
  });
});
