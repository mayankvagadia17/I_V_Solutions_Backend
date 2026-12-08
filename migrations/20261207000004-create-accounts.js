'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(60) NOT NULL CHECK (length(trim(name)) > 0),
  holder_name varchar(100) NOT NULL,
  bank_name varchar(60),
  account_last4 char(4) CHECK (account_last4 ~ '^[0-9]{4}$'),
  upi_id varchar(100) CONSTRAINT accounts_upi_id_key UNIQUE,
  qr_key varchar(200),
  balance_paise bigint NOT NULL DEFAULT 0 CHECK (balance_paise >= 0),
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX accounts_status_idx ON accounts (status);
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE accounts;`),
};
