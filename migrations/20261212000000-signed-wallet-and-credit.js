'use strict';

// The wallet becomes the customer's balance: − what they owe, + credit they have paid in advance.
// A bill paid by a worker takes the bill + charge off (−); an approved payment adds it (+);
// paying more than owed leaves credit, which pays the next open bills first (bills.credit_applied_paise).
// Existing balances and ledger rows are flipped so history reads the same way.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
ALTER TABLE bills ADD COLUMN credit_applied_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE bills ADD CONSTRAINT bills_credit_applied_chk CHECK (credit_applied_paise BETWEEN 0 AND total_paise);

ALTER TABLE customers DROP CONSTRAINT customers_wallet_balance_paise_check;
UPDATE customers SET wallet_balance_paise = -wallet_balance_paise WHERE wallet_balance_paise <> 0;

ALTER TABLE wallet_entries DROP CONSTRAINT wallet_entries_balance_after_paise_check;
ALTER TABLE wallet_entries DROP CONSTRAINT wallet_entries_source_chk;
ALTER TABLE wallet_entries DISABLE TRIGGER wallet_entries_append_only;
UPDATE wallet_entries SET amount_paise = -amount_paise, balance_after_paise = -balance_after_paise;
ALTER TABLE wallet_entries ENABLE TRIGGER wallet_entries_append_only;
ALTER TABLE wallet_entries ADD CONSTRAINT wallet_entries_source_chk CHECK (
  (type = 'bill_paid' AND amount_paise < 0 AND worker_proof_id IS NOT NULL AND customer_payment_id IS NULL)
  OR (type = 'payment_received' AND amount_paise > 0 AND customer_payment_id IS NOT NULL AND worker_proof_id IS NULL)
);
`),
  // Only possible while no customer has credit (the old schema cannot hold a positive balance).
  down: (queryInterface) =>
    queryInterface.sequelize.query(`
ALTER TABLE wallet_entries DROP CONSTRAINT wallet_entries_source_chk;
ALTER TABLE wallet_entries DISABLE TRIGGER wallet_entries_append_only;
UPDATE wallet_entries SET amount_paise = -amount_paise, balance_after_paise = -balance_after_paise;
ALTER TABLE wallet_entries ENABLE TRIGGER wallet_entries_append_only;
ALTER TABLE wallet_entries ADD CONSTRAINT wallet_entries_source_chk CHECK (
  (type = 'bill_paid' AND amount_paise > 0 AND worker_proof_id IS NOT NULL AND customer_payment_id IS NULL)
  OR (type = 'payment_received' AND amount_paise < 0 AND customer_payment_id IS NOT NULL AND worker_proof_id IS NULL)
);
ALTER TABLE wallet_entries ADD CONSTRAINT wallet_entries_balance_after_paise_check CHECK (balance_after_paise >= 0);

UPDATE customers SET wallet_balance_paise = -wallet_balance_paise WHERE wallet_balance_paise <> 0;
ALTER TABLE customers ADD CONSTRAINT customers_wallet_balance_paise_check CHECK (wallet_balance_paise >= 0);

ALTER TABLE bills DROP CONSTRAINT bills_credit_applied_chk;
ALTER TABLE bills DROP COLUMN credit_applied_paise;
`),
};
