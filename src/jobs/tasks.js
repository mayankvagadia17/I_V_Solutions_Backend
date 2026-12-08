// The scheduled jobs (section 9). Each takes { now, transaction } and is safe to run twice:
// status changes only touch rows still in the old status, and each reminder carries a data.key
// so a second run on the same India day sends nothing new.
const { QueryTypes } = require('sequelize');
const { sequelize, AuditLog, BillStatusHistory } = require('../models');
const { BILL_STATUS, WORKER_TASK_STATUS } = require('../utils/constants');
const { formatINR } = require('../utils/money');
const { indiaDate, indiaDayStart, addDays, formatDate } = require('../utils/time');
const audit = require('../services/audit');
const { notify, notifyAdmins } = require('../services/notification');

const select = (sql, replacements, transaction) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

// What is still owed on bill b: bill + charge minus verified payments.
const OWED = `(b.total_paise - COALESCE((SELECT sum(p.amount_paise) FROM customer_payments p WHERE p.bill_id = b.id AND p.status = 'verified'), 0))::bigint`;

// data.key values of this type already sent today (India time).
// ponytail: scans today's notifications of one type; add an index on (type, created_at) if they grow large.
async function sentToday(type, today, transaction) {
  const rows = await select(
    `SELECT DISTINCT data->>'key' AS key FROM notifications WHERE type = :type AND created_at >= :since`,
    { type, since: indiaDayStart(today) },
    transaction
  );
  return new Set(rows.map((r) => r.key));
}

// Sends one notification per row unless today's run already did (same data.key).
async function sendOnce(type, today, rows, build, transaction) {
  const done = await sentToday(type, today, transaction);
  let sent = 0;
  for (const row of rows) {
    const { to, key, ...message } = build(row);
    if (done.has(key)) continue;
    await notify(to, { type, ...message, data: { ...message.data, key } }, transaction);
    sent += 1;
  }
  return { sent };
}

const cardLabel = (b) => `${b.card_name} ••${b.last4}`;

// 00:05 — due bills whose repay date has passed become overdue (decision 11), with history and audit.
async function markOverdue({ now, transaction }) {
  const bills = await select(
    `UPDATE bills SET status = 'overdue', updated_at = now()
     WHERE status = 'due' AND repay_due_date < :today
     RETURNING id`,
    { today: indiaDate(now) },
    transaction
  );
  await BillStatusHistory.bulkCreate(
    bills.map((b) => ({ billId: b.id, fromStatus: BILL_STATUS.DUE, toStatus: BILL_STATUS.OVERDUE, actorType: 'system', reason: 'repay due date passed' })),
    { transaction }
  );
  await AuditLog.bulkCreate(
    bills.map((b) => ({ actorType: audit.SYSTEM.type, action: 'bill.overdue', entityType: 'bill', entityId: b.id, before: { status: 'due' }, after: { status: 'overdue' } })),
    { transaction }
  );
  return { marked: bills.length };
}

// 08:00 — each worker with an open task (to pay or rejected) whose card bill is due at the bank today.
async function bankDueToday({ now, transaction }) {
  const today = indiaDate(now);
  const bills = await select(
    `SELECT b.id, b.worker_id, b.amount_paise, c.name AS card_name, c.last4
     FROM bills b JOIN cards c ON c.id = b.card_id
     WHERE b.task_status IN (:open) AND b.bank_due_date = :today AND b.worker_id IS NOT NULL`,
    { open: [WORKER_TASK_STATUS.TO_PAY, WORKER_TASK_STATUS.REJECTED], today },
    transaction
  );
  return sendOnce('task.bank_due_today', today, bills, (b) => ({
    to: b.worker_id,
    key: `${b.id}:${today}`,
    title: 'Card bill due today',
    body: `${cardLabel(b)}: ${formatINR(b.amount_paise)}`,
    data: { screen: 'worker.task', billId: b.id },
  }), transaction);
}

const REMIND_DAYS = [3, 1, 0];

// 09:00 — customers whose due bills must be repaid in 3 days, in 1 day, or today.
async function repayReminders({ now, transaction }) {
  const today = indiaDate(now);
  const bills = await select(
    `SELECT b.id, b.customer_id, b.repay_due_date, ${OWED} AS owed, c.name AS card_name, c.last4
     FROM bills b JOIN cards c ON c.id = b.card_id JOIN users u ON u.id = b.customer_id AND u.status = 'active'
     WHERE b.status = 'due' AND b.repay_due_date IN (:dates)`,
    { dates: REMIND_DAYS.map((d) => addDays(today, d)) },
    transaction
  );
  return sendOnce('bill.repay_reminder', today, bills, (b) => ({
    to: b.customer_id,
    key: `${b.id}:${today}`,
    title: b.repay_due_date === today ? 'Payment due today' : `Payment due on ${formatDate(b.repay_due_date)}`,
    body: `${cardLabel(b)}: ${formatINR(b.owed)}`,
    data: { screen: 'customer.pay', billId: b.id },
  }), transaction);
}

// 09:00 — one summary to each admin: how many bills are overdue and what is still owed on them.
async function adminOverdueSummary({ now, transaction }) {
  const today = indiaDate(now);
  const type = 'admin.overdue_summary';
  const [row] = await select(`SELECT count(*)::int AS n, COALESCE(sum(${OWED}), 0)::bigint AS owed FROM bills b WHERE b.status = 'overdue'`, {}, transaction);
  if (!row.n || (await sentToday(type, today, transaction)).has(today)) return { sent: 0, overdue: row.n };
  const rows = await notifyAdmins(
    { type, title: `${row.n} ${row.n === 1 ? 'bill' : 'bills'} overdue, ${formatINR(row.owed)}`, data: { screen: 'admin.bills', status: 'overdue', key: today } },
    transaction
  );
  return { sent: rows.length, overdue: row.n };
}

// 10:00 — every customer with an overdue bill, every day until it is paid.
async function overduePush({ now, transaction }) {
  const today = indiaDate(now);
  const bills = await select(
    `SELECT b.id, b.customer_id, b.repay_due_date, ${OWED} AS owed, c.name AS card_name, c.last4
     FROM bills b JOIN cards c ON c.id = b.card_id JOIN users u ON u.id = b.customer_id AND u.status = 'active'
     WHERE b.status = 'overdue'`,
    {},
    transaction
  );
  return sendOnce('bill.overdue', today, bills, (b) => ({
    to: b.customer_id,
    key: `${b.id}:${today}`,
    title: 'Payment overdue',
    body: `${cardLabel(b)}: ${formatINR(b.owed)}, was due ${formatDate(b.repay_due_date)}`,
    data: { screen: 'customer.pay', billId: b.id },
  }), transaction);
}

// 1st of the month, 10:00 — customers with an active card that has no bill created this (India) month.
async function monthlyBillReminder({ now, transaction }) {
  const today = indiaDate(now);
  const month = today.slice(0, 7);
  const rows = await select(
    `SELECT c.customer_id, string_agg(c.name || ' ••' || c.last4, ', ' ORDER BY c.name) AS cards
     FROM cards c JOIN users u ON u.id = c.customer_id AND u.status = 'active'
     WHERE c.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.card_id = c.id AND b.created_at >= :monthStart)
     GROUP BY c.customer_id`,
    { monthStart: indiaDayStart(`${month}-01`) },
    transaction
  );
  return sendOnce('bill.monthly_reminder', today, rows, (r) => ({
    to: r.customer_id,
    key: `${r.customer_id}:${month}`,
    title: "Add this month's bill",
    body: r.cards,
    data: { screen: 'customer.addBill' },
  }), transaction);
}

// 03:00 — idempotency keys past their 24-hour expiry.
async function cleanIdempotencyKeys({ transaction }) {
  const rows = await select('DELETE FROM idempotency_keys WHERE expires_at < now() RETURNING key', {}, transaction);
  return { deleted: rows.length };
}

module.exports = { markOverdue, bankDueToday, repayReminders, adminOverdueSummary, overduePush, monthlyBillReminder, cleanIdempotencyKeys };
