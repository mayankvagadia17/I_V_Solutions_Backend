const Joi = require('joi');
const { uuid, idParam, billAmount, listQuery, referenceId, pastMoment, dateRange, alertsQuery, noBody } = require('./common');

module.exports = {
  idParam,
  noBody,
  alerts: alertsQuery,
  exportHistory: Joi.object({ period: Joi.string().valid('today', 'week', 'month', 'all').default('all') }),
  listTasks: listQuery(['bankDueDate', 'assignedAt'], { status: Joi.string().valid('to_pay', 'proof_sent', 'rejected') }, 'bankDueDate'),
  history: dateRange(listQuery(['reviewedAt'], {}, '-reviewedAt')),
  // Multipart text fields: joi converts amount and paidAt from strings.
  submitProof: Joi.object({
    amount: billAmount.required(),
    paidFromAccountId: uuid.required(),
    referenceId: referenceId.required(),
    paidAt: pastMoment.required(),
    note: Joi.string().trim().max(500).allow(''),
  }),
};
