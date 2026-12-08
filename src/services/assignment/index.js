// Gives a bill's task to a worker. Always inside the caller's transaction, with the bill row already locked.
const { QueryTypes } = require('sequelize');
const { sequelize, User } = require('../../models');
const { ROLES, ACCOUNT_STATUS, WORKER_TASK_STATUS, OPEN_TASK_STATUSES, ASSIGN_LOCK_ID } = require('../../utils/constants');
const audit = require('../audit');
const { notify, notifyAdmins } = require('../notification');

// Held until commit. Serialises auto-assign, change worker and worker deactivation, so two bills approved
// at once never read the same open-task counts and a worker is never picked while being deactivated.
const lock = (transaction) => sequelize.query('SELECT pg_advisory_xact_lock(:id)', { replacements: { id: ASSIGN_LOCK_ID }, transaction });

// Active worker with the fewest open tasks; ties go to the one assigned least recently (never = oldest).
async function pickWorker(transaction) {
  const [worker] = await sequelize.query(
    `SELECT u.id, u.name FROM users u
     WHERE u.role = :role AND u.status = :active
     ORDER BY (SELECT count(*) FROM bills b WHERE b.worker_id = u.id AND b.task_status IN (:open)),
              u.last_assigned_at ASC NULLS FIRST, u.id
     LIMIT 1`,
    { replacements: { role: ROLES.WORKER, active: ACCOUNT_STATUS.ACTIVE, open: OPEN_TASK_STATUSES }, type: QueryTypes.SELECT, transaction }
  );
  return worker ?? null;
}

// Sets the task on the bill (new task starts at to_pay) and stamps the worker's last assignment.
async function giveTask(bill, worker, transaction) {
  const now = new Date();
  await bill.update({ workerId: worker.id, taskStatus: WORKER_TASK_STATUS.TO_PAY, assignedAt: now }, { transaction });
  await User.update({ lastAssignedAt: now }, { where: { id: worker.id }, transaction });
}

const label = (bill, card) => `${card.name} ••${card.last4}`;

// Auto-assign (decision 10). No active worker: the bill stays with_worker without one and the admins are alerted.
async function autoAssign(bill, card, ctx, transaction) {
  await lock(transaction);
  const worker = await pickWorker(transaction);
  const data = { screen: 'admin.bill', billId: bill.id };

  if (!worker) {
    await notifyAdmins({ type: 'bill.unassigned', title: 'Bill waiting for a worker', body: `${label(bill, card)}: no active worker. Assign one with "change worker".`, data }, transaction);
    return null;
  }

  await giveTask(bill, worker, transaction);
  await audit.record(
    { actor: audit.SYSTEM, requestId: ctx.requestId, action: 'bill.assigned', entityType: 'bill', entityId: bill.id, after: { workerId: worker.id, taskStatus: bill.taskStatus } },
    transaction
  );
  await notify(worker.id, { type: 'task.assigned', title: 'New bill to pay', body: label(bill, card), data: { screen: 'worker.task', billId: bill.id } }, transaction);
  await notifyAdmins({ type: 'bill.assigned', title: `Bill assigned to ${worker.name}`, body: label(bill, card), data }, transaction);
  return worker;
}

module.exports = { lock, pickWorker, giveTask, autoAssign, label };
