'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE FUNCTION forbid_row_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END
$$;
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP FUNCTION forbid_row_change();`),
};
