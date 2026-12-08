const { AuditLog } = require('../../models');

const SYSTEM = Object.freeze({ type: 'system', id: null });

// Writes one audit row. Always inside the caller's transaction, so the change and its
// audit row commit or roll back together. Never put passwords or tokens in before/after.
async function record({ actor, action, entityType, entityId, before = null, after = null, reason = null, requestId = null }, transaction) {
  if (!transaction) throw new Error('audit.record must run inside the caller transaction');
  return AuditLog.create(
    { actorType: actor.type, actorId: actor.id ?? null, action, entityType, entityId, before, after, reason, requestId },
    { transaction }
  );
}

module.exports = { record, SYSTEM };
