'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers (user_id),
  card_id uuid NOT NULL REFERENCES cards (id),
  worker_id uuid REFERENCES users (id),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  charge_rate_bps integer NOT NULL CHECK (charge_rate_bps BETWEEN 0 AND 10000),
  charge_paise bigint NOT NULL CHECK (charge_paise >= 0),
  total_paise bigint NOT NULL,
  bank_due_date date NOT NULL,
  repay_due_date date NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'waiting_for_approval' CHECK (status IN
    ('waiting_for_approval', 'declined', 'with_worker', 'proof_to_review', 'due', 'overdue', 'paid')),
  task_status varchar(12) CHECK (task_status IN ('to_pay', 'proof_sent', 'verified', 'rejected')),
  decline_reason text,
  created_by uuid NOT NULL REFERENCES users (id),
  approved_at timestamptz,
  assigned_at timestamptz,
  proof_approved_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bills_total_chk CHECK (total_paise = amount_paise + charge_paise),
  CONSTRAINT bills_task_needs_worker_chk CHECK (task_status IS NULL OR worker_id IS NOT NULL)
);
CREATE INDEX bills_customer_status_idx ON bills (customer_id, status);
CREATE INDEX bills_worker_task_idx ON bills (worker_id, task_status);
CREATE INDEX bills_status_repay_due_idx ON bills (status, repay_due_date);
CREATE INDEX bills_status_bank_due_idx ON bills (status, bank_due_date);
CREATE INDEX bills_card_idx ON bills (card_id);
CREATE INDEX bills_created_by_idx ON bills (created_by);
CREATE INDEX bills_created_at_idx ON bills (created_at);
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE bills;`),
};
