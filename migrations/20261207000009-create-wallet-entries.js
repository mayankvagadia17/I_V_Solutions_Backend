'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE wallet_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers (user_id),
  bill_id uuid NOT NULL REFERENCES bills (id),
  type varchar(20) NOT NULL CHECK (type IN ('bill_paid', 'payment_received')),
  amount_paise bigint NOT NULL,
  balance_after_paise bigint NOT NULL CHECK (balance_after_paise >= 0),
  worker_proof_id uuid CONSTRAINT wallet_entries_worker_proof_key UNIQUE REFERENCES worker_proofs (id),
  customer_payment_id uuid CONSTRAINT wallet_entries_customer_payment_key UNIQUE REFERENCES customer_payments (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wallet_entries_source_chk CHECK (
    (type = 'bill_paid' AND amount_paise > 0 AND worker_proof_id IS NOT NULL AND customer_payment_id IS NULL)
    OR (type = 'payment_received' AND amount_paise < 0 AND customer_payment_id IS NOT NULL AND worker_proof_id IS NULL)
  )
);
CREATE INDEX wallet_entries_customer_created_idx ON wallet_entries (customer_id, created_at);
CREATE INDEX wallet_entries_bill_idx ON wallet_entries (bill_id);
CREATE TRIGGER wallet_entries_append_only BEFORE UPDATE OR DELETE ON wallet_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_row_change();
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE wallet_entries;`),
};
