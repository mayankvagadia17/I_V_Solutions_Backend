// Home screens and profiles: read-only totals straight from the tables.
const { QueryTypes } = require('sequelize');
const { sequelize, User, Customer, Card, Bill } = require('../../models');
const { BILL_STATUS } = require('../../utils/constants');
const serialize = require('../../utils/serialize');
const { stillOwed } = require('../billCycle/payments');

const one = async (sql, replacements = {}) => (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT }))[0];

// What is still owed on a bill: bill + charge minus verified payments.
const OWED = `GREATEST(0, b.total_paise - b.credit_applied_paise - COALESCE((SELECT sum(p.amount_paise) FROM customer_payments p WHERE p.bill_id = b.id AND p.status = 'verified'), 0))`;

// Admin home, all time:
//   needsAction  what an admin must do now
//   pending      what customers owe (sum of negative wallets)
//   credit       what the business holds for customers (sum of positive wallets)
//   givenOut     card bills paid for customers (approved proofs)
//   received     customer payments verified
//   profit       charges + bill fees on bills whose card payment was approved (due, overdue, paid)
//   overdue      overdue bills and what is still owed on them
async function adminHome() {
  const row = await one(`SELECT
    (SELECT count(*) FROM bills WHERE status = 'with_worker' AND worker_id IS NULL) AS without_worker,
    (SELECT count(*) FROM bills WHERE status = 'declined') AS declined,
    (SELECT count(*) FROM worker_proofs WHERE status = 'submitted') AS proofs,
    (SELECT count(*) FROM customer_payments WHERE status = 'under_review') AS payments,
    (SELECT COALESCE(sum(-wallet_balance_paise), 0)::bigint FROM customers WHERE wallet_balance_paise < 0) AS pending,
    (SELECT COALESCE(sum(wallet_balance_paise), 0)::bigint FROM customers WHERE wallet_balance_paise > 0) AS credit,
    (SELECT COALESCE(sum(amount_paise), 0)::bigint FROM worker_proofs WHERE status = 'approved') AS given_out,
    (SELECT COALESCE(sum(amount_paise), 0)::bigint FROM customer_payments WHERE status = 'verified') AS received,
    (SELECT COALESCE(sum(charge_paise + fee_paise), 0)::bigint FROM bills WHERE status IN ('due', 'overdue', 'paid')) AS profit,
    (SELECT count(*) FROM bills WHERE status = 'overdue') AS overdue_count,
    (SELECT COALESCE(sum(${OWED}), 0)::bigint FROM bills b WHERE b.status = 'overdue') AS overdue_owed`);
  const byStatus = await sequelize.query('SELECT status, count(*) AS n FROM bills GROUP BY status', { type: QueryTypes.SELECT });

  return {
    needsAction: { proofsToReview: row.proofs, paymentsToReview: row.payments, billsWithoutWorker: row.without_worker, declinedBills: row.declined },
    billsByStatus: Object.fromEntries(Object.values(BILL_STATUS).map((s) => [s, byStatus.find((r) => r.status === s)?.n ?? 0])),
    ...serialize.money('pending', row.pending),
    ...serialize.money('credit', row.credit), // overpayments customers hold as wallet credit
    ...serialize.money('givenOut', row.given_out),
    ...serialize.money('received', row.received),
    ...serialize.money('profit', row.profit),
    overdue: { count: row.overdue_count, ...serialize.money('amount', row.overdue_owed) },
  };
}

const BILLS_TO_APPROVE = 10;

// Customer home: what they owe, bills waiting for them, the next bill to pay, overdue totals, unread alerts.
async function customerHome(customerId) {
  const row = await one(`SELECT
    (SELECT wallet_balance_paise FROM customers WHERE user_id = :id) AS wallet,
    (SELECT count(*) FROM bills WHERE customer_id = :id AND status = 'waiting_for_approval') AS to_approve,
    (SELECT count(*) FROM bills WHERE customer_id = :id AND status IN ('with_worker', 'proof_to_review')) AS in_progress,
    (SELECT count(*) FROM bills b WHERE b.customer_id = :id AND b.status = 'overdue') AS overdue_count,
    (SELECT COALESCE(sum(${OWED}), 0)::bigint FROM bills b WHERE b.customer_id = :id AND b.status = 'overdue') AS overdue_owed,
    (SELECT count(*) FROM notifications WHERE user_id = :id AND read_at IS NULL) AS unread`, { id: customerId });

  const include = [{ model: Card, as: 'card', attributes: ['name', 'last4'] }];
  const [toApprove, next] = await Promise.all([
    Bill.findAll({ where: { customerId, status: BILL_STATUS.WAITING_FOR_APPROVAL }, include, order: [['createdAt', 'ASC']], limit: BILLS_TO_APPROVE }),
    Bill.findOne({ where: { customerId, status: [BILL_STATUS.DUE, BILL_STATUS.OVERDUE] }, include, order: [['repayDueDate', 'ASC'], ['createdAt', 'ASC']] }),
  ]);

  return {
    ...serialize.money('walletBalance', row.wallet),
    billsToApprove: { count: row.to_approve, bills: toApprove.map(serialize.customerBill) },
    billsInProgress: row.in_progress,
    nextDueBill: next && { ...serialize.customerBill(next), ...serialize.money('amountToPay', await stillOwed(next)) },
    overdue: { count: row.overdue_count, ...serialize.money('amount', row.overdue_owed) },
    unreadAlerts: row.unread,
  };
}

async function customerProfile(customerId) {
  const user = await User.findByPk(customerId, {
    include: [{ model: Customer, as: 'customer', include: [{ model: Card, as: 'cards' }] }],
    order: [[{ model: Customer, as: 'customer' }, { model: Card, as: 'cards' }, 'createdAt', 'ASC']],
  });
  return {
    id: user.id,
    name: user.name,
    mobile: user.mobile,
    cards: user.customer.cards.map(({ id, name, last4, holderName, holderMobile, chargeRateBps, status }) => ({ id, name, last4, holderName: holderName ?? null, holderMobile: holderMobile ?? null, chargePercent: chargeRateBps / 100, status })),
  };
}

async function workerProfile(workerId) {
  const user = await User.findByPk(workerId); // the signed-in worker: auth already checked they exist
  const row = await one(`SELECT
    (SELECT count(*) FROM bills WHERE worker_id = :id AND task_status = 'to_pay') AS to_pay,
    (SELECT count(*) FROM bills WHERE worker_id = :id AND task_status = 'proof_sent') AS proof_sent,
    (SELECT count(*) FROM bills WHERE worker_id = :id AND task_status = 'rejected') AS rejected,
    (SELECT count(*) FROM worker_proofs WHERE worker_id = :id AND status = 'approved') AS done`, { id: workerId });
  return {
    id: user.id,
    name: user.name,
    mobile: user.mobile,
    counts: { toPay: row.to_pay, proofSent: row.proof_sent, rejected: row.rejected, open: row.to_pay + row.proof_sent + row.rejected, done: row.done },
  };
}

module.exports = { adminHome, customerHome, customerProfile, workerProfile };
