const Joi = require('joi');
const { uuid, idParam, reason, date, billAmount } = require('./common');

module.exports = {
  idParam,
  noBody: Joi.object({}),
  declineBill: Joi.object({ reason: reason.required() }),
  addBill: Joi.object({ cardId: uuid.required(), amount: billAmount.required(), bankDueDate: date.required() }),
};
