'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE customer_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES bills (id),
  customer_id uuid NOT NULL REFERENCES customers (user_id),
  account_id uuid NOT NULL REFERENCES accounts (id),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  reference_id varchar(40) NOT NULL CHECK (length(reference_id) > 0 AND reference_id = upper(trim(reference_id))) CONSTRAINT customer_payments_reference_id_key UNIQUE,
  screenshot_key varchar(200) NOT NULL,
  status varchar(12) NOT NULL DEFAULT 'under_review' CHECK (status IN ('under_review', 'verified', 'rejected')),
  reject_reason text,
  reviewed_by uuid REFERENCES users (id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'rejected' OR reject_reason IS NOT NULL),
  CHECK ((status = 'under_review') = (reviewed_by IS NULL AND reviewed_at IS NULL))
);
CREATE UNIQUE INDEX customer_payments_one_under_review_per_bill ON customer_payments (bill_id) WHERE status = 'under_review';
CREATE INDEX customer_payments_bill_idx ON customer_payments (bill_id);
CREATE INDEX customer_payments_customer_idx ON customer_payments (customer_id);
CREATE INDEX customer_payments_account_idx ON customer_payments (account_id);
CREATE INDEX customer_payments_status_created_idx ON customer_payments (status, created_at);
CREATE INDEX customer_payments_reviewed_by_idx ON customer_payments (reviewed_by);
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE customer_payments;`),
};
