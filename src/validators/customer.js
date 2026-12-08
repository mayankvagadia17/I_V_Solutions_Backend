const Joi = require('joi');
const { uuid, idParam, reason, date, billAmount, noBody } = require('./common');

module.exports = {
  idParam,
  noBody,
  declineBill: Joi.object({ reason: reason.required() }),
  addBill: Joi.object({ cardId: uuid.required(), amount: billAmount.required(), bankDueDate: date.required() }),
};
