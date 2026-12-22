// Bill cycle part 1: create, approve, decline, edit, change worker (section 5.1).
// Each action is one transaction: bill row locked, status checked under the lock, history + audit + notifications written.
const { sequelize, User, Card, Bill } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { ROLES, ACCOUNT_STATUS, BILL_STATUS } = require('../../utils/constants');
const env = require('../../config/env');
const { toPaise, chargePaise } = require('../../utils/money');
const serialize = require('../../utils/serialize');
const audit = require('../audit');
const assignment = require('../assignment');
const customers = require('../customers');
const { notify, notifyAdmins } = require('../notification');
const { invalidState, lockBill, view, history } = require('./shared');

const { WAITING_FOR_APPROVAL, DECLINED, WITH_WORKER } = BILL_STATUS;
// Editing stops once proof is sent (decision 9).
const EDITABLE = [WAITING_FOR_APPROVAL, DECLINED, WITH_WORKER];

// Charge rate copied from the card, plus the flat bill fee; repay due date = bank due date (decision 11).
// An edited bill keeps the fee it was created with.
function amounts(amount, rateBps, feePaise = toPaise(env.BILL_FEE)) {
  const amountPaise = toPaise(amount);
  const charge = chargePaise(amountPaise, rateBps);
  return { amountPaise, chargePaise: charge, feePaise, totalPaise: amountPaise + charge + feePaise };
}

const waitingForApproval = (bill, card) => ({
  type: 'bill.waiting_approval',
  title: 'Bill waiting for your approval',
  body: `${assignment.label(bill, card)}: ${serialize.money('total', bill.totalPaise).total}`,
  data: { screen: 'customer.bill', billId: bill.id },
});

async function create(card, { amount, bankDueDate }, status, ctx, transaction) {
  const bill = await Bill.create(
    {
      customerId: card.customerId,
      cardId: card.id,
      ...amounts(amount, card.chargeRateBps),
      chargeRateBps: card.chargeRateBps,
      bankDueDate,
      repayDueDate: bankDueDate,
      status,
      createdBy: ctx.actor.id,
      ...(status === WITH_WORKER && { approvedAt: new Date() }),
    },
    { transaction }
  );
  await history(bill, null, ctx, null, transaction);
  await audit.record({ ...ctx, action: 'bill.created', entityType: 'bill', entityId: bill.id, after: serialize.bill(bill) }, transaction);
  return bill;
}

// Admin: the first bill of a card waits for the customer's approval.
function createFirstBill(cardId, input, ctx) {
  return sequelize.transaction(async (transaction) => {
    const card = await Card.findByPk(cardId, { transaction, lock: transaction.LOCK.SHARE });
    if (!card) throw new ApiError(404, 'NOT_FOUND', 'Card not found');
    if (card.status !== ACCOUNT_STATUS.ACTIVE) throw invalidState('Card is inactive');
    const customer = await User.findByPk(card.customerId, { transaction, lock: transaction.LOCK.SHARE });
    if (customer.status !== ACCOUNT_STATUS.ACTIVE) throw invalidState('Customer is inactive');

    const bill = await create(card, input, WAITING_FOR_APPROVAL, ctx, transaction);
    await notify(card.customerId, waitingForApproval(bill, card), transaction);
    return view(bill.id, transaction);
  });
}

// Customer: this month's bill counts as approval and is auto-assigned in the same transaction (decision 8).
// A new card typed on the bill (card) is found or created first, at the customer card rate.
// A worker may add it on the customer's behalf: then, like an admin's bill, it waits for the customer's
// approval (approve assigns it); the admins are told and the customer is asked to approve.
function addMonthlyBill(customerId, { cardId, card: newCard, ...input }, ctx) {
  return sequelize.transaction(async (transaction) => {
    const customer = await User.findOne({ where: { id: customerId, role: ROLES.CUSTOMER }, attributes: ['id', 'name', 'status'], transaction, lock: transaction.LOCK.SHARE });
    if (!customer) throw new ApiError(404, 'NOT_FOUND', 'Customer not found');
    if (customer.status !== ACCOUNT_STATUS.ACTIVE) throw invalidState('Customer is inactive');

    const card = newCard
      ? await customers.findOrCreateOwnCard(customerId, newCard, ctx, transaction)
      : await Card.findOne({ where: { id: cardId, customerId }, transaction, lock: transaction.LOCK.SHARE });
    if (!card) throw new ApiError(404, 'NOT_FOUND', 'Card not found');
    if (card.status !== ACCOUNT_STATUS.ACTIVE) throw invalidState('Card is inactive');

    const byWorker = ctx.actor.type === ROLES.WORKER;
    const bill = await create(card, input, byWorker ? WAITING_FOR_APPROVAL : WITH_WORKER, ctx, transaction);
    const what = `${assignment.label(bill, card)} ${serialize.money('total', bill.totalPaise).total}`;
    if (byWorker) {
      const worker = await User.findByPk(ctx.actor.id, { attributes: ['name'], transaction });
      await notifyAdmins({ type: 'bill.added_by_worker', title: 'Worker added a bill', body: `${worker.name} for ${customer.name}: ${what}. Waiting for the customer's approval.`, data: { screen: 'admin.bill', billId: bill.id } }, transaction);
      await notify(customerId, waitingForApproval(bill, card), transaction);
    } else {
      await assignment.autoAssign(bill, card, ctx, transaction);
      await notifyAdmins({ type: 'bill.added_by_customer', title: 'Customer added a bill', body: `${customer.name}: ${what}`, data: { screen: 'admin.bill', billId: bill.id } }, transaction);
    }
    return view(bill.id, transaction);
  }).catch(customers.cardTaken);
}

function approve(customerId, billId, ctx) {
  return sequelize.transaction(async (transaction) => {
    const bill = await lockBill({ id: billId, customerId }, transaction);
    if (bill.status !== WAITING_FOR_APPROVAL) throw invalidState(`Bill is ${bill.status}, not waiting for approval`);

    await bill.update({ status: WITH_WORKER, approvedAt: new Date() }, { transaction });
    await history(bill, WAITING_FOR_APPROVAL, ctx, null, transaction);
    await audit.record({ ...ctx, action: 'bill.approved', entityType: 'bill', entityId: bill.id, before: { status: WAITING_FOR_APPROVAL }, after: { status: WITH_WORKER } }, transaction);
    await assignment.autoAssign(bill, await Card.findByPk(bill.cardId, { transaction }), ctx, transaction);
    return view(bill.id, transaction);
  });
}

function decline(customerId, billId, reason, ctx) {
  return sequelize.transaction(async (transaction) => {
    const bill = await lockBill({ id: billId, customerId }, transaction);
    if (bill.status !== WAITING_FOR_APPROVAL) throw invalidState(`Bill is ${bill.status}, not waiting for approval`);

    await bill.update({ status: DECLINED, declineReason: reason }, { transaction });
    await history(bill, WAITING_FOR_APPROVAL, ctx, reason, transaction);
    await audit.record({ ...ctx, action: 'bill.declined', entityType: 'bill', entityId: bill.id, before: { status: WAITING_FOR_APPROVAL }, after: { status: DECLINED }, reason }, transaction);
    const customer = await User.findByPk(customerId, { attributes: ['name'], transaction });
    await notifyAdmins({ type: 'bill.declined', title: 'Customer declined a bill', body: `${customer.name}: ${reason}`, data: { screen: 'admin.bill', billId: bill.id } }, transaction);
    return view(bill.id, transaction);
  });
}

// Admin edit (decision 9). Only an amount change after approval sends the bill back (open task cancelled);
// any edit of a declined bill sends it back too; a due-date change alone keeps the status.
function edit(billId, { amount, bankDueDate }, ctx) {
  return sequelize.transaction(async (transaction) => {
    const bill = await lockBill({ id: billId }, transaction);
    if (!EDITABLE.includes(bill.status)) throw invalidState(`Bill is ${bill.status}: it cannot be edited once proof is sent`);

    const changes = {};
    if (amount !== undefined && toPaise(amount) !== bill.amountPaise) Object.assign(changes, amounts(amount, bill.chargeRateBps, bill.feePaise));
    if (bankDueDate !== undefined && bankDueDate !== bill.bankDueDate) Object.assign(changes, { bankDueDate, repayDueDate: bankDueDate });
    if (!Object.keys(changes).length) return view(bill.id, transaction);

    const from = bill.status;
    const backToApproval = from === DECLINED || (from === WITH_WORKER && 'amountPaise' in changes);
    if (backToApproval) {
      Object.assign(changes, { status: WAITING_FOR_APPROVAL, declineReason: null, approvedAt: null, workerId: null, taskStatus: null, assignedAt: null });
    }

    const before = serialize.bill(bill);
    await bill.update(changes, { transaction });
    if (backToApproval) await history(bill, from, ctx, from === DECLINED ? 'edited after decline' : 'amount changed', transaction);
    await audit.record({ ...ctx, action: 'bill.updated', entityType: 'bill', entityId: bill.id, before, after: serialize.bill(bill) }, transaction);
    if (backToApproval) await notify(bill.customerId, waitingForApproval(bill, await Card.findByPk(bill.cardId, { transaction })), transaction);
    return view(bill.id, transaction);
  });
}

// Admin: hand the task to another worker, or assign a bill left without one. The new worker starts at to_pay.
function changeWorker(billId, workerId, ctx) {
  return sequelize.transaction(async (transaction) => {
    const bill = await lockBill({ id: billId }, transaction);
    if (bill.status !== WITH_WORKER) throw invalidState(`Bill is ${bill.status}: the worker can only change before proof is sent`);

    await assignment.lock(transaction); // a worker cannot be deactivated while being given this task
    const worker = await User.findOne({ where: { id: workerId, role: ROLES.WORKER }, transaction });
    if (!worker) throw new ApiError(404, 'NOT_FOUND', 'Worker not found');
    if (worker.status !== ACCOUNT_STATUS.ACTIVE) throw invalidState('Worker is inactive');
    if (bill.workerId === worker.id) throw invalidState('This worker already has the bill');

    const before = { workerId: bill.workerId, taskStatus: bill.taskStatus };
    await assignment.giveTask(bill, worker, transaction);
    await history(bill, WITH_WORKER, ctx, 'worker changed', transaction);
    await audit.record({ ...ctx, action: 'bill.worker_changed', entityType: 'bill', entityId: bill.id, before, after: { workerId: bill.workerId, taskStatus: bill.taskStatus } }, transaction);

    const card = await Card.findByPk(bill.cardId, { transaction });
    const label = assignment.label(bill, card);
    await notify(before.workerId, { type: 'task.reassigned', title: 'Task reassigned', body: `${label} was given to another worker`, data: { screen: 'worker.tasks' } }, transaction);
    await notify(worker.id, { type: 'task.assigned', title: 'New bill to pay', body: label, data: { screen: 'worker.task', billId: bill.id } }, transaction);
    return view(bill.id, transaction);
  });
}

module.exports = { createFirstBill, addMonthlyBill, approve, decline, edit, changeWorker };
