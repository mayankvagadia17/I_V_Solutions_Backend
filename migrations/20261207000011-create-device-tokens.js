'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE device_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  token text NOT NULL CONSTRAINT device_tokens_token_key UNIQUE,
  platform varchar(10) NOT NULL CHECK (platform IN ('android', 'ios')),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX device_tokens_user_idx ON device_tokens (user_id);
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE device_tokens;`),
};
