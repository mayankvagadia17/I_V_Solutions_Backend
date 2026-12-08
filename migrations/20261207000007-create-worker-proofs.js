'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE worker_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES bills (id),
  worker_id uuid NOT NULL REFERENCES users (id),
  paid_from_account_id uuid NOT NULL REFERENCES accounts (id),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  reference_id varchar(40) NOT NULL CHECK (length(reference_id) > 0 AND reference_id = upper(trim(reference_id))) CONSTRAINT worker_proofs_reference_id_key UNIQUE,
  paid_at timestamptz NOT NULL,
  note varchar(500),
  screenshot_key varchar(200) NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'rejected')),
  reject_reason text,
  reviewed_by uuid REFERENCES users (id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'rejected' OR reject_reason IS NOT NULL),
  CHECK ((status = 'submitted') = (reviewed_by IS NULL AND reviewed_at IS NULL))
);
CREATE UNIQUE INDEX worker_proofs_one_submitted_per_bill ON worker_proofs (bill_id) WHERE status = 'submitted';
CREATE INDEX worker_proofs_bill_idx ON worker_proofs (bill_id);
CREATE INDEX worker_proofs_worker_idx ON worker_proofs (worker_id);
CREATE INDEX worker_proofs_account_idx ON worker_proofs (paid_from_account_id);
CREATE INDEX worker_proofs_status_created_idx ON worker_proofs (status, created_at);
CREATE INDEX worker_proofs_reviewed_by_idx ON worker_proofs (reviewed_by);
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE worker_proofs;`),
};
