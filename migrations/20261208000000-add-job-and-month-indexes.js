'use strict';

// Found with EXPLAIN in Phase 10 (docs section 10):
// - the jobs' "already sent today?" check filters notifications by type and time;
// - the admin bill list's ?month= filters on bank_due_date alone.
// ponytail: plain CREATE INDEX locks writes while it builds; use CREATE INDEX CONCURRENTLY outside a transaction once tables are large.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE INDEX notifications_type_created_idx ON notifications (type, created_at);
CREATE INDEX bills_bank_due_idx ON bills (bank_due_date);
`),
  down: (queryInterface) =>
    queryInterface.sequelize.query(`
DROP INDEX notifications_type_created_idx;
DROP INDEX bills_bank_due_idx;
`),
};
