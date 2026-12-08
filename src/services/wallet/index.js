// The wallet is what the customer owes. wallet_entries is the ledger (append-only, source of truth);
// customers.wallet_balance_paise is updated with it in the caller's transaction (decision 7).
const { Customer, WalletEntry } = require('../../models');

const TYPES = Object.freeze({ BILL_PAID: 'bill_paid', PAYMENT_RECEIVED: 'payment_received' });

// amountPaise is signed: + when a proof is approved (owes more), − when a payment is approved (owes less).
// The customer row is locked, so two entries for one customer never read the same balance.
// One entry per proof / payment is enforced by UNIQUE columns; the balance can never go below 0 (CHECK).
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

module.exports = { record, TYPES };
