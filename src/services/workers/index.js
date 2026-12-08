// Admin view of workers: the list with open task counts, and the performance report.
// Creating and editing the worker's user row is in services/users.
const { QueryTypes } = require('sequelize');
const { sequelize, User } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { ROLES, OPEN_TASK_STATUSES, BUSINESS_TZ } = require('../../utils/constants');
const { order, pageOptions, listResult, userSearch } = require('../../utils/list');
const serialize = require('../../utils/serialize');

const openTasksSql = (workerIdColumn) =>
  `(SELECT count(*)::int FROM bills b WHERE b.worker_id = ${workerIdColumn}
     AND b.task_status IN (${OPEN_TASK_STATUSES.map((s) => sequelize.escape(s)).join(', ')}))`;
const OPEN_TASKS = sequelize.literal(openTasksSql('"User"."id"'));

const summary = (u) => ({
  id: u.id,
  name: u.name,
  mobile: u.mobile,
  status: u.status,
  openTaskCount: u.get('openTaskCount'),
  lastAssignedAt: u.lastAssignedAt ?? null,
  lastLoginAt: u.lastLoginAt ?? null,
  createdAt: u.createdAt,
});

async function list(query) {
  const { rows, count } = await User.findAndCountAll({
    where: { role: ROLES.WORKER, ...(query.status && { status: query.status }), ...userSearch(query.search) },
    attributes: { include: [[OPEN_TASKS, 'openTaskCount']] },
    order: [...order(query.sort, { openTaskCount: OPEN_TASKS }), ['id', 'ASC']],
    ...pageOptions(query),
  });
  return listResult(query, rows, count, summary);
}

// Report for the India-time dates from..to (both included), counted by when the admin reviewed each proof.
//   tasksDone       proofs approved in the range
//   rejections      proofs rejected in the range
//   avgHoursToProof from the bill being assigned to this worker until the approved proof was sent
async function report(workerId, { from, to }) {
  const worker = await User.findOne({ where: { id: workerId, role: ROLES.WORKER } });
  if (!worker) throw new ApiError(404, 'NOT_FOUND', 'Worker not found');

  const [row] = await sequelize.query(
    `WITH r AS (
       SELECT (CAST(:from AS date))::timestamp AT TIME ZONE :tz AS start,
              (CAST(:to AS date) + 1)::timestamp AT TIME ZONE :tz AS finish
     )
     SELECT
       count(*) FILTER (WHERE p.status = 'approved')::int AS tasks_done,
       coalesce(sum(p.amount_paise) FILTER (WHERE p.status = 'approved'), 0)::bigint AS amount_paid_paise,
       count(*) FILTER (WHERE p.status = 'rejected')::int AS rejections,
       avg(extract(epoch FROM p.created_at - b.assigned_at))
         FILTER (WHERE p.status = 'approved' AND b.worker_id = p.worker_id AND b.assigned_at <= p.created_at) AS avg_seconds,
       ${openTasksSql(':workerId')} AS open_tasks
     FROM r
     LEFT JOIN worker_proofs p ON p.worker_id = :workerId AND p.reviewed_at >= r.start AND p.reviewed_at < r.finish
     LEFT JOIN bills b ON b.id = p.bill_id`,
    { replacements: { workerId, from, to, tz: BUSINESS_TZ }, type: QueryTypes.SELECT }
  );

  return {
    worker: { id: worker.id, name: worker.name, status: worker.status },
    from,
    to,
    tasksDone: row.tasks_done,
    ...serialize.money('amountPaid', row.amount_paid_paise),
    rejections: row.rejections,
    avgHoursToProof: row.avg_seconds === null ? null : Math.round((Number(row.avg_seconds) / 3600) * 10) / 10,
    openTasks: row.open_tasks,
  };
}

module.exports = { list, report };
