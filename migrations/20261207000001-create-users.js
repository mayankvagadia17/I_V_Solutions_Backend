'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role varchar(10) NOT NULL CHECK (role IN ('admin', 'worker', 'customer')),
  name varchar(100) NOT NULL CHECK (length(trim(name)) > 0),
  mobile char(10) NOT NULL CONSTRAINT users_mobile_key UNIQUE CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  password_hash varchar(100) NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  must_change_password boolean NOT NULL DEFAULT true,
  token_version integer NOT NULL DEFAULT 0 CHECK (token_version >= 0),
  failed_login_count integer NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until timestamptz,
  last_login_at timestamptz,
  last_assigned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_role_status_idx ON users (role, status);
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE users;`),
};
