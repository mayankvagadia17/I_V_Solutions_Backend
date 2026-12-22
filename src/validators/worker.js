const Joi = require('joi');
const { uuid, idParam, billAmount, listQuery, referenceId, pastMoment, dateRange, alertsQuery, noBody, search, date, newCard, reason, exportPeriod: period, walletQuery } = require('./common');

module.exports = {
  idParam,
  noBody,
  alerts: alertsQuery,
  exportHistory: period,
  exportTransactions: period,
  wallet: walletQuery,
  exportWallet: period,
  // Customer repayments to review (same as the admin's).
  listPayments: listQuery(['createdAt'], { status: Joi.string().valid('under_review', 'verified', 'rejected').default('under_review') }, 'createdAt'),
  rejectPayment: Joi.object({ reason: reason.required() }),
  // Active customers to add a bill for, by name or mobile.
  listCustomers: listQuery(['name'], { search }, 'name'),
  // A bill on the customer's behalf: a saved card (cardId) or one typed in (card), not both.
  addBill: Joi.object({ customerId: uuid.required(), cardId: uuid, card: newCard, amount: billAmount.required(), bankDueDate: date.required() }).xor('cardId', 'card'),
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
