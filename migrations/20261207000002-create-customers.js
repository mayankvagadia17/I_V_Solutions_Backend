'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE customers (
  user_id uuid PRIMARY KEY REFERENCES users (id),
  wallet_balance_paise bigint NOT NULL DEFAULT 0 CHECK (wallet_balance_paise >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE customers;`),
};
