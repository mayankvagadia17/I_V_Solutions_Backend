// Bill cycle part 2: the worker's proof of paying the card bill, and the admin's review (sections 3.1 steps 4–5, 10).
const { UniqueConstraintError } = require('sequelize');
const { sequelize, User, Customer, Card, Bill, Account, WorkerProof } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { ACCOUNT_STATUS, BILL_STATUS, WORKER_TASK_STATUS, PROOF_STATUS } = require('../../utils/constants');
const { toPaise } = require('../../utils/money');
const { order, pageOptions, listResult } = require('../../utils/list');
const serialize = require('../../utils/serialize');
const storage = require('../storage');
const audit = require('../audit');
const wallet = require('../wallet');
const { notify, notifyAdmins } = require('../notification');
const { label } = require('../assignment');
const { invalidState, lockBill, view, history } = require('./shared');
const tasks = require('./tasks');
const accounts = require('../accounts');
const { stillOwed, applyCredit, lockCustomer } = require('./payments');

const { WITH_WORKER, PROOF_TO_REVIEW, DUE } = BILL_STATUS;
const { TO_PAY, PROOF_SENT, VERIFIED, REJECTED } = WORKER_TASK_STATUS;

const duplicateReference = (err) => {
  if (err instanceof UniqueConstraintError && err.parent?.constraint === 'worker_proofs_reference_id_key') {
    throw new ApiError(409, 'DUPLICATE_REFERENCE', 'This reference ID has already been used for another proof');
  }
  throw err;
};

// Worker: only on an own task at to_pay or rejected. The screenshot is saved first and removed if anything fails.
async function submit(workerId, billId, { amount, paidFromAccountId, referenceId, paidAt, note }, file, ctx) {
  const { key } = await storage.save(file.buffer, file.ext);
  try {
    return await sequelize
      .transaction(async (transaction) => {
        const bill = await lockBill({ id: billId, workerId }, transaction, 'Task not found');
        if (bill.status !== WITH_WORKER || ![TO_PAY, REJECTED].includes(bill.taskStatus)) {
          throw invalidState(`Task is ${bill.taskStatus}: proof can be sent only for a task to pay or a rejected one`);
        }
        // Decision 15: the card bill itself, without the charge.
        const amountPaise = toPaise(amount);
        if (amountPaise !== bill.amountPaise) {
          throw new ApiError(400, 'AMOUNT_MISMATCH', `Amount must equal the bill amount, ${serialize.money('amount', bill.amountPaise).amount}`);
        }
        const account = await Account.findByPk(paidFromAccountId, { transaction });
        if (!account) throw new ApiError(404, 'NOT_FOUND', 'Account not found');
        if (account.status !== ACCOUNT_STATUS.ACTIVE) throw invalidState('Account is inactive');

        const proof = await WorkerProof.create(
          { billId, workerId, paidFromAccountId, amountPaise, referenceId, paidAt, note: note || null, screenshotKey: key },
          { transaction }
        );
        await bill.update({ status: PROOF_TO_REVIEW, taskStatus: PROOF_SENT }, { transaction });
        await history(bill, WITH_WORKER, ctx, null, transaction);
        await audit.record({ ...ctx, action: 'proof.submitted', entityType: 'worker_proof', entityId: proof.id, after: serialize.proof(proof) }, transaction);
        const card = await Card.findByPk(bill.cardId, { transaction });
        await notifyAdmins({ type: 'proof.submitted', title: 'Proof to review', body: `${label(bill, card)}: ${serialize.money('amount', amountPaise).amount}`, data: { screen: 'admin.proof', proofId: proof.id, billId } }, transaction);
        return { proof: serialize.proof(proof), task: await tasks.get(workerId, bill.id, transaction) };
      })
      .catch(duplicateReference);
  } catch (err) {
    await storage.remove(key).catch(() => {});
    throw err;
  }
}

async function list(query) {
  const { rows, count } = await WorkerProof.findAndCountAll({
    where: { status: query.status },
    include: [
      { model: User, as: 'worker', attributes: ['id', 'name'] },
      { model: Account, as: 'paidFromAccount', attributes: ['id', 'name'] },
      {
        model: Bill,
        as: 'bill',
        include: [
          { model: Card, as: 'card', attributes: ['name', 'last4'] },
          { model: Customer, as: 'customer', attributes: ['userId'], include: [{ model: User, as: 'user', attributes: ['name'] }] },
        ],
      },
    ],
    order: [...order(query.sort), ['id', 'ASC']],
    ...pageOptions(query),
  });
  return listResult(query, rows, count, serialize.adminProof);
}

// Locks the proof, then its bill (same order everywhere, so two reviews never deadlock).
async function lockForReview(proofId, transaction) {
  const proof = await WorkerProof.findByPk(proofId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!proof) throw new ApiError(404, 'NOT_FOUND', 'Proof not found');
  if (proof.status !== PROOF_STATUS.SUBMITTED) throw invalidState(`Proof is already ${proof.status}`);
  const bill = await lockBill({ id: proof.billId }, transaction);
  return { proof, bill };
}

// One transaction: proof approved, task verified, bill due, wallet down by bill + charge, any credit
// used on it (credit first), history, audit, notifications.
function approve(proofId, ctx) {
  return sequelize.transaction(async (transaction) => {
    const unlocked = await WorkerProof.findByPk(proofId, { attributes: ['billId'], transaction });
    if (!unlocked) throw new ApiError(404, 'NOT_FOUND', 'Proof not found');
    const { customerId } = await Bill.findByPk(unlocked.billId, { attributes: ['customerId'], transaction });
    await lockCustomer(customerId, transaction);
    const { proof, bill } = await lockForReview(proofId, transaction);
    const reviewedAt = new Date();

    await proof.update({ status: PROOF_STATUS.APPROVED, reviewedBy: ctx.actor.id, reviewedAt }, { transaction });
    await bill.update({ status: DUE, taskStatus: VERIFIED, proofApprovedAt: reviewedAt }, { transaction });
    const entry = await wallet.record(
      { customerId: bill.customerId, billId: bill.id, type: wallet.TYPES.BILL_PAID, amountPaise: -bill.totalPaise, workerProofId: proof.id },
      transaction
    );
    await history(bill, PROOF_TO_REVIEW, ctx, null, transaction);
    await applyCredit(bill.customerId, ctx, transaction);
    await bill.reload({ transaction });
    // The card bill was paid out of this business account.
    const accountBalanceAfterPaise = await accounts.move(proof.paidFromAccountId, -proof.amountPaise, transaction);
    await audit.record(
      {
        ...ctx, action: 'proof.approved', entityType: 'worker_proof', entityId: proof.id,
        before: { status: PROOF_STATUS.SUBMITTED, billStatus: PROOF_TO_REVIEW },
        after: { status: PROOF_STATUS.APPROVED, billStatus: bill.status, walletEntryId: entry.id, walletAmountPaise: entry.amountPaise, walletBalanceAfterPaise: entry.balanceAfterPaise, accountId: proof.paidFromAccountId, accountBalanceAfterPaise },
      },
      transaction
    );
    const total = serialize.money('total', bill.totalPaise).total;
    await notify(proof.workerId, { type: 'proof.approved', title: 'Proof verified', body: total, data: { screen: 'worker.history', proofId: proof.id } }, transaction);
    const owed = await stillOwed(bill, transaction);
    await notify(
      bill.customerId,
      owed
        ? { type: 'bill.due', title: `Your card bill is paid. Please pay ${serialize.money('owed', owed).owed}`, body: `Pay by ${bill.repayDueDate}`, data: { screen: 'customer.pay', billId: bill.id } }
        : { type: 'bill.paid_from_credit', title: 'Your card bill is paid from your wallet credit', body: total, data: { screen: 'customer.wallet', billId: bill.id } },
      transaction
    );
    return { proof: serialize.adminProof(proof), bill: await view(bill.id, transaction) };
  });
}

// The task goes back to the same worker as rejected; they upload a new proof.
function reject(proofId, reason, ctx) {
  return sequelize.transaction(async (transaction) => {
    const { proof, bill } = await lockForReview(proofId, transaction);

    await proof.update({ status: PROOF_STATUS.REJECTED, rejectReason: reason, reviewedBy: ctx.actor.id, reviewedAt: new Date() }, { transaction });
    await bill.update({ status: WITH_WORKER, taskStatus: REJECTED }, { transaction });
    await history(bill, PROOF_TO_REVIEW, ctx, reason, transaction);
    await audit.record(
      { ...ctx, action: 'proof.rejected', entityType: 'worker_proof', entityId: proof.id, before: { status: PROOF_STATUS.SUBMITTED }, after: { status: PROOF_STATUS.REJECTED }, reason },
      transaction
    );
    await notify(proof.workerId, { type: 'proof.rejected', title: 'Proof rejected', body: reason, data: { screen: 'worker.task', billId: bill.id } }, transaction);
    return { proof: serialize.adminProof(proof), bill: await view(bill.id, transaction) };
  });
}

async function readScreenshot(proofId) {
  const proof = await WorkerProof.findByPk(proofId, { attributes: ['id', 'screenshotKey'] });
  if (!proof) throw new ApiError(404, 'NOT_FOUND', 'Proof not found');
  return storage.read(proof.screenshotKey);
}

module.exports = { submit, list, approve, reject, readScreenshot };
