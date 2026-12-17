const Joi = require('joi');
const { last4, name, mobile, uuid, idParam, reason, date, billAmount, noBody, listQuery, referenceId, billStatus, BILL_SORT, alertsQuery } = require('./common');

// Bank name, last 4 digits and who holds the card: all required when the customer adds one.
const newCard = Joi.object({
  name: Joi.string().trim().min(2).max(60).required(),
  last4: last4.required(),
  holderName: name.required(),
  holderMobile: mobile.required(),
});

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
