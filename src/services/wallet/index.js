// The wallet is the customer's balance: − what they owe, + credit (an overpayment). wallet_entries is the ledger (append-only, source of truth);
// customers.wallet_balance_paise is updated with it in the caller's transaction (decision 7).
const { Op } = require('sequelize');
const { Customer, WalletEntry, Bill, Card } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { toRupees } = require('../../utils/money');
const { periodStart, toCsv, indiaDateTime } = require('../accounts');
const { order, pageOptions, listResult } = require('../../utils/list');
const serialize = require('../../utils/serialize');

const TYPES = Object.freeze({ BILL_PAID: 'bill_paid', PAYMENT_RECEIVED: 'payment_received' });

// amountPaise is signed: − when a proof is approved (owes more), + when a payment is approved (owes less).
// The customer row is locked, so two entries for one customer never read the same balance.
// One entry per proof / payment is enforced by UNIQUE columns.
async function record({ customerId, billId, type, amountPaise, workerProofId = null, customerPaymentId = null }, transaction) {
  if (!transaction) throw new Error('wallet.record must run inside the caller transaction');
  const customer = await Customer.findByPk(customerId, { transaction, lock: transaction.LOCK.UPDATE });
  const balanceAfterPaise = customer.walletBalancePaise + amountPaise;

  const entry = await WalletEntry.create(
    { customerId, billId, type, amountPaise, balanceAfterPaise, workerProofId, customerPaymentId },
    { transaction }
  );
  await customer.update({ walletBalancePaise: balanceAfterPaise }, { transaction });
  return entry;
}

// The customer's own wallet: balance owed plus the ledger, newest first.
async function list(customerId, query) {
  const customer = await Customer.findByPk(customerId, { attributes: ['walletBalancePaise'] });
  const { rows, count } = await WalletEntry.findAndCountAll({
    where: { customerId },
    include: [{ model: Bill, as: 'bill', attributes: ['id'], include: [{ model: Card, as: 'card', attributes: ['name', 'last4'] }] }],
    order: [...order(query.sort), ['id', 'DESC']],
    ...pageOptions(query),
  });
  return { ...listResult(query, rows, count, serialize.walletEntry), ...serialize.money('walletBalance', customer.walletBalancePaise) };
}

// Staff (admin, worker): any customer's wallet. 404 for an unknown customer.
async function listFor(customerId, query) {
  if (!(await Customer.findByPk(customerId, { attributes: ['userId'] }))) throw new ApiError(404, 'NOT_FOUND', 'Customer not found');
  return list(customerId, query);
}

// The customer's ledger in the period as a CSV file, oldest first.
async function exportCsv(customerId, period) {
  if (!(await Customer.findByPk(customerId, { attributes: ['userId'] }))) throw new ApiError(404, 'NOT_FOUND', 'Customer not found');
  const from = periodStart(period);
  const rows = await WalletEntry.findAll({
    where: { customerId, ...(from && { createdAt: { [Op.gte]: from } }) },
    include: [{ model: Bill, as: 'bill', attributes: ['id'], include: [{ model: Card, as: 'card', attributes: ['name', 'last4'] }] }],
    order: [['createdAt', 'ASC'], ['id', 'ASC']],
  });
  const rs = (paise) => toRupees(Number(paise)).toFixed(2);
  return toCsv([
    ['Date', 'Type', 'Card', 'Bill (Rs)', 'Payment (Rs)', 'Balance after (Rs)'],
    ...rows.map((e) => [
      indiaDateTime.format(e.createdAt),
      e.type === TYPES.BILL_PAID ? 'Card bill paid' : 'Payment received',
      e.bill?.card ? `${e.bill.card.name} ${e.bill.card.last4}` : '',
      e.amountPaise < 0 ? rs(-e.amountPaise) : '',
      e.amountPaise > 0 ? rs(e.amountPaise) : '',
      rs(e.balanceAfterPaise),
    ]),
  ]);
}

module.exports = { record, list, listFor, exportCsv, TYPES };
