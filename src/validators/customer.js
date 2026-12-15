const Joi = require('joi');
const { last4, uuid, idParam, reason, date, billAmount, noBody, listQuery, referenceId, billStatus, BILL_SORT, alertsQuery } = require('./common');

module.exports = {
  addCard: Joi.object({ name: Joi.string().trim().min(2).max(60).required(), last4: last4.required() }),
  idParam,
  noBody,
  declineBill: Joi.object({ reason: reason.required() }),
  // Multipart text fields: joi converts amount from a string.
  submitPayment: Joi.object({ amount: billAmount.required(), accountId: uuid.required(), referenceId: referenceId.required() }),
  listBills: listQuery(BILL_SORT, { status: billStatus, cardId: uuid }),
  alerts: alertsQuery,
  wallet: listQuery(['createdAt'], {}, '-createdAt'),
  addBill: Joi.object({ cardId: uuid.required(), amount: billAmount.required(), bankDueDate: date.required() }),
};
