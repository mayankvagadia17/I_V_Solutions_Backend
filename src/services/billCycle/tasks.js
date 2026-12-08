// Worker reads: own tasks and own finished work. Every query is filtered by the worker's id.
const { sequelize, User, Customer, Card, Bill, WorkerProof } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { OPEN_TASK_STATUSES, PROOF_STATUS } = require('../../utils/constants');
const { order, pageOptions, listResult, indiaDateRange } = require('../../utils/list');
const serialize = require('../../utils/serialize');

// The reason the admin gave when rejecting this worker's latest proof for the bill.
const LAST_REJECT_REASON = sequelize.literal(
  `(SELECT p.reject_reason FROM worker_proofs p
    WHERE p.bill_id = "Bill"."id" AND p.worker_id = "Bill"."worker_id" AND p.status = 'rejected'
    ORDER BY p.reviewed_at DESC LIMIT 1)`
);

const billIncludes = () => [
  { model: Card, as: 'card', attributes: ['name', 'last4'] },
  { model: Customer, as: 'customer', attributes: ['userId'], include: [{ model: User, as: 'user', attributes: ['name'] }] },
];

async function list(workerId, query) {
  const { rows, count } = await Bill.findAndCountAll({
    where: { workerId, taskStatus: query.status ?? OPEN_TASK_STATUSES },
    attributes: { include: [[LAST_REJECT_REASON, 'lastRejectReason']] },
    include: billIncludes(),
    order: [...order(query.sort), ['id', 'ASC']],
    ...pageOptions(query),
  });
  return listResult(query, rows, count, serialize.task);
}

// Any status, while the bill is still this worker's; after a change of worker it is a 404.
async function get(workerId, billId, transaction) {
  const bill = await Bill.findOne({
    where: { id: billId, workerId },
    attributes: { include: [[LAST_REJECT_REASON, 'lastRejectReason']] },
    include: billIncludes(),
    transaction,
  });
  if (!bill) throw new ApiError(404, 'NOT_FOUND', 'Task not found');
  return serialize.task(bill);
}

// Finished work: this worker's approved proofs, by review time.
async function history(workerId, query) {
  const reviewedAt = indiaDateRange(query.from, query.to);
  const { rows, count } = await WorkerProof.findAndCountAll({
    where: { workerId, status: PROOF_STATUS.APPROVED, ...(reviewedAt && { reviewedAt }) },
    include: [{ model: Bill, as: 'bill', include: billIncludes() }],
    order: [...order(query.sort), ['id', 'ASC']],
    ...pageOptions(query),
  });
  return listResult(query, rows, count, serialize.proof);
}

module.exports = { list, get, history };
