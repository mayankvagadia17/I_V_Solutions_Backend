'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE idempotency_keys (
  user_id uuid NOT NULL REFERENCES users (id),
  key varchar(100) NOT NULL,
  method varchar(10) NOT NULL,
  path varchar(300) NOT NULL,
  request_hash char(64) NOT NULL,
  status_code integer,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE INDEX idempotency_keys_expires_idx ON idempotency_keys (expires_at);
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE idempotency_keys;`),
};
