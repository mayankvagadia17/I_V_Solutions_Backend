'use strict';

// Raw SQL so CHECKs, partial indexes and triggers are exact. A multi-statement
// query runs as one implicit transaction in Postgres, so each step is atomic.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type varchar(10) NOT NULL CHECK (actor_type IN ('admin', 'customer', 'worker', 'system')),
  actor_id uuid REFERENCES users (id),
  action varchar(60) NOT NULL,
  entity_type varchar(40) NOT NULL,
  entity_id uuid NOT NULL,
  before jsonb,
  after jsonb,
  reason text,
  request_id varchar(64),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (actor_type = 'system' OR actor_id IS NOT NULL)
);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_type, entity_id);
CREATE INDEX audit_logs_actor_created_idx ON audit_logs (actor_id, created_at);
CREATE INDEX audit_logs_action_created_idx ON audit_logs (action, created_at);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at);
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_row_change();
`),
  down: (queryInterface) => queryInterface.sequelize.query(`DROP TABLE audit_logs;`),
};
