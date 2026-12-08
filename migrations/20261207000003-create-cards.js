'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers (user_id),
  name varchar(60) NOT NULL CHECK (length(trim(name)) > 0),
  last4 char(4) NOT NULL CHECK (last4 ~ '^[0-9]{4}$'),
  charge_rate_bps integer NOT NULL CHECK (charge_rate_bps BETWEEN 0 AND 10000),
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cards_customer_name_last4_key UNIQUE (customer_id, name, last4)
);
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE cards;`),
};
