const Joi = require('joi');
const { newCard, uuid, idParam, reason, date, billAmount, noBody, listQuery, referenceId, billStatus, BILL_SORT, alertsQuery } = require('./common');

module.exports = {
  addCard: newCard,
  idParam,
  noBody,
  declineBill: Joi.object({ reason: reason.required() }),
  // Multipart text fields: joi converts amount from a string.
  submitPayment: Joi.object({ amount: billAmount.required(), accountId: uuid.required(), referenceId: referenceId.required() }),
  listBills: listQuery(BILL_SORT, { status: billStatus, cardId: uuid }),
  alerts: alertsQuery,
  wallet: listQuery(['createdAt'], {}, '-createdAt'),
  // A saved card (cardId) or a new one typed on the bill (card), not both.
  addBill: Joi.object({ cardId: uuid, card: newCard, amount: billAmount.required(), bankDueDate: date.required() }).xor('cardId', 'card'),
};
