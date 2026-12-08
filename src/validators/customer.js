const Joi = require('joi');
const { uuid, idParam, reason, date, billAmount, noBody, listQuery, referenceId } = require('./common');

module.exports = {
  idParam,
  noBody,
  declineBill: Joi.object({ reason: reason.required() }),
  // Multipart text fields: joi converts amount from a string.
  submitPayment: Joi.object({ amount: billAmount.required(), accountId: uuid.required(), referenceId: referenceId.required() }),
  wallet: listQuery(['createdAt'], {}, '-createdAt'),
  addBill: Joi.object({ cardId: uuid.required(), amount: billAmount.required(), bankDueDate: date.required() }),
};
