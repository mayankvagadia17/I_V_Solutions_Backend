// Phase 7: home summaries, bill lists and detail, alerts, profiles, audit log.
const { db, resetDb } = require('../helpers/db');
const { makeUser, bearer, api, newKey } = require('../helpers/api');
const fx = require('../helpers/fixtures');
const wallet = require('../../src/services/wallet');

let admin, worker, customer, card, account;
beforeEach(async () => {
  await resetDb();
  admin = await makeUser('admin');
  worker = await makeUser('worker', { name: 'Sunil Yadav' });
  customer = await makeUser('customer', { name: 'Ramesh Patel', mobile: '9988776655' });
  card = await fx.card(customer.id);
  account = await fx.account();
});

const get = (path, as = admin) => api().get(`/api/v1${path}`).set(bearer(as));
const post = (path, body, as = admin) => api().post(`/api/v1${path}`).set(bearer(as)).set('Idempotency-Key', newKey()).send(body);
const billFor = (over = {}, c = card) => fx.bill({ customerId: c.customerId, cardId: c.id, createdBy: admin.id }, over);

// ₹45,230 bill, ₹678 charge, approved proof → wallet +₹45,908.
async function provedBill(over = {}) {
  const b = await billFor({ status: 'due', workerId: worker.id, taskStatus: 'verified', ...over });
  const proof = await fx.proof({ billId: b.id, workerId: worker.id, accountId: account.id }, { status: 'approved', reviewedBy: admin.id, reviewedAt: new Date() });
  await db.sequelize.transaction((t) => wallet.record({ customerId: b.customerId, billId: b.id, type: 'bill_paid', amountPaise: -b.totalPaise, workerProofId: proof.id }, t));
  return { bill: b, proof };
}

describe('GET /admin/home', () => {
  it('counts what needs action and totals pending, given out, received, profit and overdue', async () => {
    await billFor(); // waiting_for_approval
    await billFor({ status: 'declined' });
    await billFor({ status: 'with_worker' }); // no worker
    const sent = await billFor({ status: 'proof_to_review', workerId: worker.id, taskStatus: 'proof_sent' });
    await fx.proof({ billId: sent.id, workerId: worker.id, accountId: account.id });
    const { bill: overdue } = await provedBill({ status: 'overdue' });
    const { bill: paid } = await provedBill();
    const pay = await fx.payment({ billId: paid.id, customerId: customer.id, accountId: account.id }, { status: 'verified', reviewedBy: admin.id, reviewedAt: new Date() });
    await db.sequelize.transaction((t) => wallet.record({ customerId: customer.id, billId: paid.id, type: 'payment_received', amountPaise: pay.amountPaise, customerPaymentId: pay.id }, t));
    await paid.update({ status: 'paid' });
    const { bill: due } = await provedBill();
    await fx.payment({ billId: due.id, customerId: customer.id, accountId: account.id }); // under review

    const res = await get('/admin/home');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      needsAction: { proofsToReview: 1, paymentsToReview: 1, billsWithoutWorker: 1, declinedBills: 1 },
      billsByStatus: { waiting_for_approval: 1, declined: 1, with_worker: 1, proof_to_review: 1, due: 1, overdue: 1, paid: 1 },
      pendingPaise: 2 * 4590800, pending: '₹91,816.00',
      creditPaise: 0, credit: '₹0.00',
      givenOutPaise: 3 * 4523000, givenOut: '₹1,35,690.00',
      receivedPaise: 4590800, received: '₹45,908.00',
      profitPaise: 3 * 67800, profit: '₹2,034.00',
      overdue: { count: 1, amountPaise: 4590800, amount: '₹45,908.00' },
    });
    expect(overdue.status).toBe('overdue');
    expect((await get('/admin/home', customer)).status).toBe(403);
  });
});

describe('admin bills', () => {
  it('lists with filters (status, customer, worker, card, month, unassigned, search), sort and paging', async () => {
    const other = await makeUser('customer');
    const otherCard = await fx.card(other.id, { name: 'ICICI Amazon Pay', last4: '7310' });
    const a = await billFor({ status: 'with_worker', workerId: worker.id, taskStatus: 'to_pay', bankDueDate: '2026-11-05', repayDueDate: '2026-11-05' });
    const b = await billFor({ status: 'with_worker', bankDueDate: '2026-12-31', repayDueDate: '2026-12-31', amountPaise: 100000, chargePaise: 1500, totalPaise: 101500 });
    const c = await billFor({ bankDueDate: '2027-01-01', repayDueDate: '2027-01-01' }, otherCard);

    const all = await get('/admin/bills');
    expect(all.body).toMatchObject({ total: 3, page: 1, pageSize: 20 });
    expect(all.body.data.find((x) => x.id === a.id)).toMatchObject({ customer: { id: customer.id, name: 'Ramesh Patel', mobile: '9988776655' }, worker: { id: worker.id, name: 'Sunil Yadav' }, card: { name: 'HDFC Millennia', last4: '4821' } });

    const ids = async (q) => (await get(`/admin/bills?${q}`)).body.data.map((x) => x.id);
    expect(await ids('status=waiting_for_approval')).toEqual([c.id]);
    expect(await ids(`customerId=${other.id}`)).toEqual([c.id]);
    expect(await ids(`workerId=${worker.id}`)).toEqual([a.id]);
    expect(await ids(`cardId=${otherCard.id}`)).toEqual([c.id]);
    expect(await ids('month=2026-12')).toEqual([b.id]);
    expect(await ids('month=2026-11')).toEqual([a.id]);
    expect(await ids('unassigned=true')).toEqual([b.id]);
    expect(await ids('sort=bankDueDate')).toEqual([a.id, b.id, c.id]);
    expect(await ids('sort=total&pageSize=1')).toEqual([b.id]);
    // search: name part (any case), start of mobile, card last 4; combines with other filters
    expect((await ids('search=ramesh')).sort()).toEqual([a.id, b.id].sort());
    expect((await ids('search=9988')).sort()).toEqual([a.id, b.id].sort());
    expect(await ids(`search=${otherCard.last4}`)).toEqual([c.id]);
    expect(await ids('search=ramesh&month=2026-12')).toEqual([b.id]);
    expect(await ids('search=%25')).toEqual([]);
    expect((await get('/admin/bills?search=ramesh&pageSize=1')).body).toMatchObject({ total: 2, data: [expect.anything()] });

    for (const q of ['status=open', 'month=2026-13', 'sort=amount', 'customerId=1', 'pageSize=500']) expect((await get(`/admin/bills?${q}`)).status).toBe(400);
    expect((await get('/admin/bills', worker)).status).toBe(403);
  });

  it('detail: bill, customer, worker, every proof and payment, amount still owed, history with actors', async () => {
    const b = await billFor({ status: 'due', workerId: worker.id, taskStatus: 'verified' });
    await fx.proof({ billId: b.id, workerId: worker.id, accountId: account.id }, { status: 'rejected', rejectReason: 'Blurry', reviewedBy: admin.id, reviewedAt: new Date() });
    const good = await fx.proof({ billId: b.id, workerId: worker.id, accountId: account.id }, { status: 'approved', reviewedBy: admin.id, reviewedAt: new Date() });
    await fx.payment({ billId: b.id, customerId: customer.id, accountId: account.id });
    await db.BillStatusHistory.create({ billId: b.id, fromStatus: 'proof_to_review', toStatus: 'due', actorType: 'admin', actorId: admin.id });

    const res = await get(`/admin/bills/${b.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: b.id, status: 'due', amountToPayPaise: 4590800, customer: { name: 'Ramesh Patel' }, worker: { name: 'Sunil Yadav' } });
    expect(res.body.data.proofs.map((p) => p.status)).toEqual(['rejected', 'approved']);
    expect(res.body.data.proofs[1]).toMatchObject({ id: good.id, screenshotUrl: `/api/v1/admin/proofs/${good.id}/screenshot`, paidFromAccount: { id: account.id } });
    expect(res.body.data.payments).toEqual([expect.objectContaining({ status: 'under_review', screenshotUrl: expect.stringContaining('/admin/payments/') })]);
    expect(res.body.data.history).toEqual([expect.objectContaining({ toStatus: 'due', actor: { id: admin.id, name: admin.name, role: 'admin' } })]);

    expect((await get('/admin/bills/00000000-0000-4000-8000-000000000999')).status).toBe(404);
    expect((await get(`/admin/bills/${b.id}`, customer)).status).toBe(403);
  });
});

describe('customer reads', () => {
  it('home: owed, bills to approve, next bill to pay (with amount still owed), overdue, unread alerts', async () => {
    const waiting = await billFor();
    await billFor({ status: 'with_worker' });
    await provedBill({ status: 'overdue', repayDueDate: '2026-11-01' });
    const { bill: due } = await provedBill({ repayDueDate: '2026-12-25' });
    await db.Notification.bulkCreate([{ userId: customer.id, type: 'x', title: 'One' }, { userId: customer.id, type: 'x', title: 'Two', readAt: new Date() }]);
    const otherCustomer = await makeUser('customer');
    await billFor({}, await fx.card(otherCustomer.id)); // not theirs

    const res = await get('/customer/home', customer);
    expect(res.body.data).toMatchObject({
      walletBalancePaise: -2 * 4590800,
      billsToApprove: { count: 1, bills: [expect.objectContaining({ id: waiting.id })] },
      billsInProgress: 1,
      nextDueBill: { status: 'overdue', amountToPayPaise: 4590800 },
      overdue: { count: 1, amountPaise: 4590800, amount: '₹45,908.00' },
      unreadAlerts: 1,
    });
    expect(res.body.data.billsToApprove.bills[0]).not.toHaveProperty('workerId');
    expect(due.status).toBe('due');

    const empty = await get('/customer/home', otherCustomer);
    expect(empty.body.data).toMatchObject({ walletBalancePaise: 0, nextDueBill: null, overdue: { count: 0, amountPaise: 0 } });
    expect((await get('/customer/home', admin)).status).toBe(403);
  });

  it('bills: own only, filtered, without worker details; detail with payments; others are 404', async () => {
    const mine = await billFor({ status: 'with_worker', workerId: worker.id, taskStatus: 'to_pay' });
    const { bill: due } = await provedBill();
    await fx.payment({ billId: due.id, customerId: customer.id, accountId: account.id });
    const other = await makeUser('customer');
    const theirs = await billFor({}, await fx.card(other.id));

    const list = await get('/customer/bills', customer);
    expect(list.body.total).toBe(2);
    expect(list.body.data[0]).not.toHaveProperty('worker');
    expect(list.body.data[0]).not.toHaveProperty('taskStatus');
    expect((await get('/customer/bills?status=due', customer)).body.data.map((x) => x.id)).toEqual([due.id]);
    expect((await get('/customer/bills?customerId=x', customer)).status).toBe(400);

    const detail = await get(`/customer/bills/${due.id}`, customer);
    expect(detail.body.data).toMatchObject({ id: due.id, card: { name: 'HDFC Millennia', last4: '4821' }, amountToPayPaise: 4590800 });
    expect(detail.body.data.payments).toEqual([expect.objectContaining({ status: 'under_review', account: { id: account.id, name: account.name } })]);
    expect(detail.body.data.payments[0]).not.toHaveProperty('screenshotUrl');
    expect(detail.body.data).not.toHaveProperty('workerId');

    expect((await get(`/customer/bills/${theirs.id}`, customer)).status).toBe(404);
    expect((await get(`/customer/bills/${mine.id}`, worker)).status).toBe(403);
  });

  it('profile: name, mobile and cards with charge %', async () => {
    await fx.card(customer.id, { name: 'SBI Cashback', last4: '1111', chargeRateBps: 200, status: 'inactive' });
    const res = await get('/customer/profile', customer);
    expect(res.body.data).toEqual({
      id: customer.id, name: 'Ramesh Patel', mobile: '9988776655',
      cards: [
        { id: card.id, name: 'HDFC Millennia', last4: '4821', holderName: null, holderMobile: null, chargePercent: 1.5, status: 'active' },
        expect.objectContaining({ name: 'SBI Cashback', chargePercent: 2, status: 'inactive' }),
      ],
    });
  });
});

describe('worker profile', () => {
  it('counts own open tasks by status and finished work', async () => {
    await billFor({ status: 'with_worker', workerId: worker.id, taskStatus: 'to_pay' });
    await billFor({ status: 'with_worker', workerId: worker.id, taskStatus: 'rejected' });
    await provedBill();
    await billFor({ status: 'with_worker', workerId: (await makeUser('worker')).id, taskStatus: 'to_pay' });

    const res = await get('/worker/profile', worker);
    expect(res.body.data).toEqual({ id: worker.id, name: 'Sunil Yadav', mobile: worker.mobile, counts: { toPay: 1, proofSent: 0, rejected: 1, open: 2, done: 1 } });
    expect((await get('/worker/profile', customer)).status).toBe(403);
  });
});

describe.each([['admin'], ['worker'], ['customer']])('%s alerts', (role) => {
  const as = () => ({ admin, worker, customer })[role];

  it('lists own alerts newest first with the unread count; marks one or all read; others are 404', async () => {
    const [older, newer] = await db.Notification.bulkCreate([
      { userId: as().id, type: 'bill.due', title: 'Older', data: { screen: 'x' }, createdAt: new Date(Date.now() - 60000) },
      { userId: as().id, type: 'bill.due', title: 'Newer' },
    ]);
    const someoneElse = await db.Notification.create({ userId: (await makeUser(role)).id, type: 'x', title: 'Not yours' });

    const list = await get(`/${role}/alerts`, as());
    expect(list.body).toMatchObject({ total: 2, unreadCount: 2 });
    expect(list.body.data.map((n) => n.title)).toEqual(['Newer', 'Older']);
    expect(list.body.data[1]).toMatchObject({ id: older.id, type: 'bill.due', data: { screen: 'x' }, read: false, readAt: null });

    const read = await post(`/${role}/alerts/${newer.id}/read`, undefined, as());
    expect(read.body.data).toMatchObject({ id: newer.id, read: true });
    const again = await post(`/${role}/alerts/${newer.id}/read`, undefined, as());
    expect(again.body.data.readAt).toBe(read.body.data.readAt);
    expect((await get(`/${role}/alerts?unread=true`, as())).body).toMatchObject({ total: 1, unreadCount: 1 });

    expect((await post(`/${role}/alerts/${someoneElse.id}/read`, undefined, as())).status).toBe(404);
    expect((await post(`/${role}/alerts/read-all`, undefined, as())).body.data).toEqual({ updated: 1 });
    expect((await get(`/${role}/alerts`, as())).body.unreadCount).toBe(0);
    expect((await db.Notification.findByPk(someoneElse.id)).readAt).toBeNull();

    expect((await post(`/${role}/alerts/read-all`, { all: true }, as())).status).toBe(400);
    expect((await get(`/${role}/alerts?sort=title`, as())).status).toBe(400);
  });
});

describe('GET /admin/audit-log', () => {
  it('filters by entity, actor, action and India-time dates; newest first; read-only and admin only', async () => {
    const created = await post('/admin/customers', { name: 'Kavita Joshi', mobile: '9812345670', tempPassword: 'Temp2026pass' });
    const id = created.body.data.id;
    await api().patch(`/api/v1/admin/customers/${id}`).set(bearer(admin)).send({ name: 'Kavita J.' });
    await db.AuditLog.create({ actorType: 'system', action: 'bill.assigned', entityType: 'bill', entityId: card.id, createdAt: new Date('2026-01-01T20:00:00Z') });

    const all = await get('/admin/audit-log');
    expect(all.body.total).toBe(3);
    expect(all.body.data[0]).toMatchObject({ action: 'customer.updated', actorType: 'admin', actor: { id: admin.id, role: 'admin' }, entityType: 'user', entityId: id });
    expect(all.body.data[0].before).toMatchObject({ name: 'Kavita Joshi' });

    const n = async (q) => (await get(`/admin/audit-log?${q}`)).body.total;
    expect(await n(`entityType=user&entityId=${id}`)).toBe(2);
    expect(await n('action=customer.created')).toBe(1);
    expect(await n(`actorId=${admin.id}`)).toBe(2);
    expect(await n('actorType=system')).toBe(1);
    // 2026-01-01T20:00Z is 2 Jan in India.
    expect(await n('from=2026-01-02&to=2026-01-02')).toBe(1);
    expect(await n('to=2026-01-01')).toBe(0);

    for (const q of ['entityType=password', 'action=DROP TABLE', 'from=2026-02-01&to=2026-01-01', 'sort=action']) expect((await get(`/admin/audit-log?${q}`)).status).toBe(400);
    expect((await get('/admin/audit-log', worker)).status).toBe(403);
  });
});
