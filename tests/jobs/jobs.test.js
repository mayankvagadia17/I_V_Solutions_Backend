// Scheduled jobs, called directly with a fixed "now" (section 9). Dates are India dates.
const cron = require('node-cron');
const { db, resetDb } = require('../helpers/db');
const fx = require('../helpers/fixtures');
const jobs = require('../../src/jobs');
const { runJob } = require('../../src/jobs/runner');

// 09:00 India time on 5 Dec 2026 (03:30 UTC).
const NOW = new Date('2026-12-05T03:30:00Z');
const run = (name, now = NOW) => jobs.run(name, { now });

let admin, worker, customer, card, account;
beforeEach(async () => {
  await resetDb();
  admin = await fx.user('admin');
  worker = await fx.user('worker');
  const c = await fx.customer();
  customer = await db.User.findByPk(c.userId);
  card = await fx.card(customer.id);
  account = await fx.account();
});
afterEach(() => jest.restoreAllMocks());

const bill = (over = {}, c = card) => fx.bill({ customerId: c.customerId, cardId: c.id, createdBy: admin.id }, over);
const notes = (where = {}) => db.Notification.findAll({ where, order: [['createdAt', 'ASC']] });

describe('markOverdue', () => {
  it('moves due bills past their repay date to overdue with history and audit; runs once per bill', async () => {
    const late = await bill({ status: 'due', repayDueDate: '2026-12-04' });
    const today = await bill({ status: 'due', repayDueDate: '2026-12-05' });
    const waiting = await bill({ repayDueDate: '2026-11-01' }); // not due: untouched

    expect(await run('markOverdue')).toEqual({ marked: 1 });
    expect((await db.Bill.findByPk(late.id)).status).toBe('overdue');
    expect((await db.Bill.findByPk(today.id)).status).toBe('due');
    expect((await db.Bill.findByPk(waiting.id)).status).toBe('waiting_for_approval');
    expect(await db.BillStatusHistory.findAll({ where: { billId: late.id } })).toEqual([expect.objectContaining({ fromStatus: 'due', toStatus: 'overdue', actorType: 'system', actorId: null })]);
    expect(await db.AuditLog.findAll({ where: { action: 'bill.overdue' } })).toEqual([expect.objectContaining({ actorType: 'system', entityId: late.id })]);

    expect(await run('markOverdue')).toEqual({ marked: 0 });
  });

  it('uses the India date: 00:30 on 6 Dec in India is still 5 Dec in UTC', async () => {
    const b = await bill({ status: 'due', repayDueDate: '2026-12-05' });
    expect(await run('markOverdue', new Date('2026-12-05T18:00:00Z'))).toEqual({ marked: 0 }); // 23:30 IST, 5 Dec
    expect(await run('markOverdue', new Date('2026-12-05T19:00:00Z'))).toEqual({ marked: 1 }); // 00:30 IST, 6 Dec
    expect((await db.Bill.findByPk(b.id)).status).toBe('overdue');
  });
});

describe('bankDueToday', () => {
  it("tells the worker about open tasks due at the bank today, once", async () => {
    const due = await bill({ status: 'with_worker', workerId: worker.id, taskStatus: 'to_pay', bankDueDate: '2026-12-05' });
    await bill({ status: 'with_worker', workerId: worker.id, taskStatus: 'rejected', bankDueDate: '2026-12-05' });
    await bill({ status: 'proof_to_review', workerId: worker.id, taskStatus: 'proof_sent', bankDueDate: '2026-12-05' }); // already paid
    await bill({ status: 'with_worker', workerId: worker.id, taskStatus: 'to_pay', bankDueDate: '2026-12-06' });

    expect(await run('bankDueToday')).toEqual({ sent: 2 });
    expect((await notes({ userId: worker.id }))[0]).toMatchObject({ type: 'task.bank_due_today', title: 'Card bill due today', body: 'HDFC Millennia ••4821: ₹45,230.00', data: { screen: 'worker.task' } });
    expect((await notes()).map((n) => n.data.billId)).toContain(due.id);
    expect(await run('bankDueToday')).toEqual({ sent: 0 });
  });
});

describe('repayReminders', () => {
  it('reminds 3 days before, 1 day before and on the day, with what is still owed; once a day', async () => {
    await bill({ status: 'due', repayDueDate: '2026-12-08' }); // in 3 days
    await bill({ status: 'due', repayDueDate: '2026-12-07' }); // in 2 days: no reminder
    await bill({ status: 'due', repayDueDate: '2026-12-06' }); // tomorrow
    const today = await bill({ status: 'due', repayDueDate: '2026-12-05' });
    await fx.payment({ billId: today.id, customerId: customer.id, accountId: account.id }, { amountPaise: 1000000, status: 'verified', reviewedBy: admin.id, reviewedAt: new Date() });
    await bill({ status: 'overdue', repayDueDate: '2026-12-05' }); // overdue has its own push

    expect(await run('repayReminders')).toEqual({ sent: 3 });
    const sent = await notes({ type: 'bill.repay_reminder' });
    expect(sent.map((n) => n.title).sort()).toEqual(['Payment due on 6 Dec 2026', 'Payment due on 8 Dec 2026', 'Payment due today']);
    expect(sent.find((n) => n.title === 'Payment due today')).toMatchObject({ userId: customer.id, body: 'HDFC Millennia ••4821: ₹35,908.00', data: { screen: 'customer.pay', billId: today.id } });

    expect(await run('repayReminders')).toEqual({ sent: 0 });
    // Next day (6 Dec): the 7 Dec bill is 1 day away and the 6 Dec bill is due today; new keys, so both are sent.
    expect(await run('repayReminders', new Date('2026-12-06T03:30:00Z'))).toEqual({ sent: 2 });
  });

  it('skips deactivated customers', async () => {
    await bill({ status: 'due', repayDueDate: '2026-12-05' });
    await customer.update({ status: 'inactive' });
    expect(await run('repayReminders')).toEqual({ sent: 0 });
  });
});

describe('adminOverdueSummary and overduePush', () => {
  it('sends each active admin one summary, and each customer one push per overdue bill, once a day', async () => {
    const admin2 = await fx.user('admin');
    await fx.user('admin', { status: 'inactive' });
    const a = await bill({ status: 'overdue', repayDueDate: '2026-12-01' });
    await bill({ status: 'overdue', repayDueDate: '2026-12-02' });
    await bill({ status: 'due', repayDueDate: '2026-12-20' });

    expect(await run('adminOverdueSummary')).toEqual({ sent: 2, overdue: 2 });
    expect((await notes({ type: 'admin.overdue_summary' })).map((n) => [n.userId, n.title]).sort()).toEqual(
      [[admin.id, '2 bills overdue, ₹91,816.00'], [admin2.id, '2 bills overdue, ₹91,816.00']].sort()
    );
    expect(await run('adminOverdueSummary')).toEqual({ sent: 0, overdue: 2 });

    expect(await run('overduePush')).toEqual({ sent: 2 });
    expect((await notes({ type: 'bill.overdue' })).find((n) => n.data.billId === a.id)).toMatchObject({
      userId: customer.id, title: 'Payment overdue', body: 'HDFC Millennia ••4821: ₹45,908.00, was due 1 Dec 2026',
    });
    expect(await run('overduePush')).toEqual({ sent: 0 });
  });

  it('sends no summary when nothing is overdue', async () => {
    expect(await run('adminOverdueSummary')).toEqual({ sent: 0, overdue: 0 });
  });
});

describe('monthlyBillReminder', () => {
  it("reminds customers with an active card that has no bill this India month, listing those cards, once", async () => {
    const icici = await fx.card(customer.id, { name: 'ICICI Amazon Pay', last4: '7310' });
    await fx.card(customer.id, { name: 'Closed Card', last4: '0000', status: 'inactive' });
    const old = await bill({}, card);
    // HDFC's last bill was created in November (India time); ICICI has one from 1 Dec 00:30 IST.
    await db.sequelize.query(`UPDATE bills SET created_at = '2026-11-30T18:00:00Z' WHERE id = :id`, { replacements: { id: old.id } });
    const fresh = await bill({}, icici);
    await db.sequelize.query(`UPDATE bills SET created_at = '2026-11-30T19:00:00Z' WHERE id = :id`, { replacements: { id: fresh.id } });

    const other = await fx.customer();
    await fx.card(other.userId);
    const gone = await fx.customer();
    await fx.card(gone.userId);
    await db.User.update({ status: 'inactive' }, { where: { id: gone.userId } });

    const first = new Date('2026-12-01T04:30:00Z'); // 1 Dec, 10:00 IST
    expect(await run('monthlyBillReminder', first)).toEqual({ sent: 2 });
    expect((await notes({ userId: customer.id }))).toEqual([
      expect.objectContaining({ type: 'bill.monthly_reminder', title: "Add this month's bill", body: 'HDFC Millennia ••4821', data: { screen: 'customer.addBill', key: `${customer.id}:2026-12` } }),
    ]);
    expect(await run('monthlyBillReminder', first)).toEqual({ sent: 0 });
  });
});

describe('cleanIdempotencyKeys', () => {
  it('deletes keys past their expiry and keeps live ones', async () => {
    const base = { userId: admin.id, method: 'POST', path: '/x', requestHash: 'a'.repeat(64) };
    await db.IdempotencyKey.bulkCreate([
      { ...base, key: 'old', expiresAt: new Date(Date.now() - 1000) },
      { ...base, key: 'live', expiresAt: new Date(Date.now() + 3600000) },
    ]);
    expect(await run('cleanIdempotencyKeys')).toEqual({ deleted: 1 });
    expect((await db.IdempotencyKey.findAll()).map((k) => k.key)).toEqual(['live']);
  });
});

describe('runner and schedule', () => {
  it('skips a job whose lock another instance holds, and never throws when a job fails', async () => {
    const t = await db.sequelize.transaction();
    try {
      await db.sequelize.query("SELECT pg_advisory_xact_lock(7302, hashtext('markOverdue'))", { transaction: t });
      expect(await run('markOverdue')).toEqual({ skipped: true });
    } finally {
      await t.rollback();
    }
    expect(await runJob('broken', async () => { throw new Error('boom'); })).toEqual({ failed: true, error: 'boom' });
  });

  it('schedules all seven jobs in India time, and stops them', async () => {
    const stop = jest.fn();
    const schedule = jest.spyOn(cron, 'schedule').mockImplementation(() => ({ stop }));
    const scheduler = jobs.start();
    expect(schedule).toHaveBeenCalledTimes(7);
    expect(schedule.mock.calls.map(([expr, , opts]) => [opts.name, expr, opts.timezone])).toContainEqual(['adminOverdueSummary', '0 9 * * *', 'Asia/Kolkata']);
    expect(schedule.mock.calls.every(([, , opts]) => opts.noOverlap)).toBe(true);

    const tick = schedule.mock.calls.find(([, , opts]) => opts.name === 'cleanIdempotencyKeys')[1];
    expect(await tick()).toEqual({ deleted: 0 });

    // stop() waits for a job that is still running.
    const running = tick();
    let done = false;
    running.then(() => (done = true));
    await scheduler.stop();
    expect(done).toBe(true);
    expect(stop).toHaveBeenCalledTimes(7);
  });
});
