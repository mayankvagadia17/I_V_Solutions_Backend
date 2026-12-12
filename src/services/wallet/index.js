// The wallet is the customer's balance: − what they owe, + credit (an overpayment). wallet_entries is the ledger (append-only, source of truth);
// customers.wallet_balance_paise is updated with it in the caller's transaction (decision 7).
const { Customer, WalletEntry, Bill, Card } = require('../../models');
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

module.exports = { record, list, TYPES };
