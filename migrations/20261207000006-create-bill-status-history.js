'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE bill_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES bills (id),
  from_status varchar(24),
  to_status varchar(24) NOT NULL,
  actor_type varchar(10) NOT NULL CHECK (actor_type IN ('admin', 'customer', 'worker', 'system')),
  actor_id uuid REFERENCES users (id),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (actor_type = 'system' OR actor_id IS NOT NULL)
);
CREATE INDEX bill_status_history_bill_idx ON bill_status_history (bill_id, created_at);
CREATE INDEX bill_status_history_actor_idx ON bill_status_history (actor_id);
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE bill_status_history;`),
};
