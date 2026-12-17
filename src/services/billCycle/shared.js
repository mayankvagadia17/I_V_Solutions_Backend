// Helpers shared by the bill-cycle services. All run inside the caller's transaction.
const { User, Card, Bill, BillStatusHistory } = require('../../models');
const ApiError = require('../../utils/ApiError');
const serialize = require('../../utils/serialize');

const invalidState = (message) => new ApiError(409, 'INVALID_STATE', message);

// Row lock only: FOR UPDATE cannot lock the outer joins an include would add.
async function lockBill(where, transaction, notFoundMessage = 'Bill not found') {
  const bill = await Bill.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
  if (!bill) throw new ApiError(404, 'NOT_FOUND', notFoundMessage);
  return bill;
}

async function view(id, transaction) {
  const bill = await Bill.findByPk(id, {
    include: [
      { model: Card, as: 'card', attributes: ['name', 'last4', 'holderName', 'holderMobile'] },
      { model: User, as: 'worker', attributes: ['id', 'name'] },
    ],
    transaction,
  });
  return serialize.bill(bill);
}

// One bill_status_history row: from → the bill's current status.
const history = (bill, fromStatus, ctx, reason, transaction) =>
  BillStatusHistory.create(
    { billId: bill.id, fromStatus, toStatus: bill.status, actorType: ctx.actor.type, actorId: ctx.actor.id, reason },
    { transaction }
  );

module.exports = { invalidState, lockBill, view, history };
