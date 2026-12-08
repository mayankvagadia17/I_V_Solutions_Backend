const { AuditLog, User } = require('../../models');
const { order, pageOptions, listResult, indiaDateRange } = require('../../utils/list');
const serialize = require('../../utils/serialize');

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

// Read-only audit trail for admins. from/to are India-time dates.
async function list(query) {
  const createdAt = indiaDateRange(query.from, query.to);
  const where = {
    ...(query.entityType && { entityType: query.entityType }),
    ...(query.entityId && { entityId: query.entityId }),
    ...(query.actorId && { actorId: query.actorId }),
    ...(query.actorType && { actorType: query.actorType }),
    ...(query.action && { action: query.action }),
    ...(createdAt && { createdAt }),
  };
  const { rows, count } = await AuditLog.findAndCountAll({
    where,
    include: [{ model: User, as: 'actor', attributes: ['id', 'name', 'role'] }],
    order: [...order(query.sort), ['id', 'DESC']],
    ...pageOptions(query),
  });
  return listResult(query, rows, count, serialize.auditLog);
}

module.exports = { record, list, SYSTEM };
