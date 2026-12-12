// Bill cycle steps 6–7: the customer pays the business and uploads proof; the admin reviews it (sections 3.1, 10).
const { UniqueConstraintError } = require('sequelize');
const { sequelize, User, Customer, Card, Bill, Account, CustomerPayment } = require('../../models');
const env = require('../../config/env');
const ApiError = require('../../utils/ApiError');
const { ACCOUNT_STATUS, BILL_STATUS, CUSTOMER_PAYMENT_STATUS } = require('../../utils/constants');
const { toPaise } = require('../../utils/money');
const { order, pageOptions, listResult } = require('../../utils/list');
const serialize = require('../../utils/serialize');
const storage = require('../storage');
const audit = require('../audit');
const wallet = require('../wallet');
const accounts = require('../accounts');
const { notify, notifyAdmins } = require('../notification');
const { label } = require('../assignment');
const { invalidState, lockBill, view, history } = require('./shared');

const { DUE, OVERDUE, PAID } = BILL_STATUS;
const { UNDER_REVIEW, VERIFIED, REJECTED } = CUSTOMER_PAYMENT_STATUS;
const PAYABLE = [DUE, OVERDUE];

// Decision 5. Mutable only so tests can switch it; the app reads PART_PAYMENTS_ENABLED once.
const settings = { partPayments: env.PART_PAYMENTS_ENABLED };

// Bill + charge minus wallet credit used on it and payments already verified; never below 0 (an overpayment is credit).
async function stillOwed(bill, transaction) {
  const paid = await CustomerPayment.sum('amountPaise', { where: { billId: bill.id, status: VERIFIED }, transaction });
  return Math.max(0, bill.totalPaise - bill.creditAppliedPaise - (paid ?? 0));
}

// Credit first: money the customer has paid in advance pays their open bills, oldest repay date first;
// a bill it covers fully is paid. Free credit = wallet balance + what open bills still owe.
// Call with the customer row already locked (lockCustomer), so two reviews never share the same credit.
async function applyCredit(customerId, ctx, transaction) {
  const customer = await Customer.findByPk(customerId, { transaction });
  const open = await Bill.findAll({
    where: { customerId, status: PAYABLE },
    order: [['repayDueDate', 'ASC'], ['createdAt', 'ASC']],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  const owed = await Promise.all(open.map((b) => stillOwed(b, transaction)));
  let credit = customer.walletBalancePaise + owed.reduce((a, b) => a + b, 0);
  for (const [i, bill] of open.entries()) {
    if (credit <= 0) break;
    const take = Math.min(credit, owed[i]);
    if (!take) continue;
    credit -= take;
    const from = bill.status;
    const paidOff = take === owed[i];
    await bill.update({ creditAppliedPaise: bill.creditAppliedPaise + take, ...(paidOff && { status: PAID, paidAt: new Date() }) }, { transaction });
    if (paidOff) await history(bill, from, ctx, 'paid from wallet credit', transaction);
    await audit.record(
      { ...ctx, action: 'bill.credit_applied', entityType: 'bill', entityId: bill.id, before: { status: from }, after: { status: bill.status, creditAppliedPaise: bill.creditAppliedPaise } },
      transaction
    );
  }
}

// Reviews that move money lock the customer first, so credit is applied by one review at a time
// (customer → payment/proof → bill → other bills of the customer, the same order everywhere).
const lockCustomer = (customerId, transaction) => Customer.findByPk(customerId, { transaction, lock: transaction.LOCK.UPDATE });

const activeAccounts = () => Account.findAll({ where: { status: ACCOUNT_STATUS.ACTIVE }, order: [['name', 'ASC'], ['id', 'ASC']] });

// Pay screen: what to pay, where to pay it (every active account, with its QR if it has one, decision 14).
async function payScreen(customerId, billId) {
  const bill = await Bill.findOne({ where: { id: billId, customerId }, include: [{ model: Card, as: 'card', attributes: ['name', 'last4'] }] });
  if (!bill) throw new ApiError(404, 'NOT_FOUND', 'Bill not found');
  if (!PAYABLE.includes(bill.status)) throw invalidState(`Bill is ${bill.status}: only a due or overdue bill can be paid`);

  const pending = await CustomerPayment.findOne({ where: { billId, status: UNDER_REVIEW } });
  return {
    bill: serialize.bill(bill),
    ...serialize.money('amountToPay', await stillOwed(bill)),
    partPaymentsEnabled: settings.partPayments,
    pendingPayment: pending && serialize.payment(pending),
    accounts: (await activeAccounts()).map(serialize.payAccount),
  };
}

// QR images of active accounts, for the pay screen. Business accounts are shared, so any customer may see them.
async function readAccountQr(accountId) {
  const account = await Account.findOne({ where: { id: accountId, status: ACCOUNT_STATUS.ACTIVE }, attributes: ['id', 'qrKey'] });
  if (!account?.qrKey) throw new ApiError(404, 'NOT_FOUND', 'No QR image for this account');
  return storage.read(account.qrKey);
}

const paymentConflict = (err) => {
  if (err instanceof UniqueConstraintError && err.parent?.constraint === 'customer_payments_reference_id_key') {
    throw new ApiError(409, 'DUPLICATE_REFERENCE', 'This reference ID has already been used for another payment');
  }
  throw err;
};

// Customer: own due/overdue bill, one payment under review at a time. Screenshot saved first, removed on failure.
async function submit(customerId, billId, { amount, accountId, referenceId }, file, ctx) {
  const { key } = await storage.save(file.buffer, file.ext);
  try {
    return await sequelize
      .transaction(async (transaction) => {
        const bill = await lockBill({ id: billId, customerId }, transaction);
        if (!PAYABLE.includes(bill.status)) throw invalidState(`Bill is ${bill.status}: only a due or overdue bill can be paid`);
        if (await CustomerPayment.count({ where: { billId, status: UNDER_REVIEW }, transaction })) {
          throw invalidState('A payment for this bill is already under review');
        }

        const amountPaise = toPaise(amount);
        const owed = await stillOwed(bill, transaction);
        // Paying more is allowed: the extra becomes wallet credit. Less only while part payments are on.
        if (!settings.partPayments && amountPaise < owed) {
          throw new ApiError(400, 'AMOUNT_MISMATCH', `Amount must be at least ${serialize.money('owed', owed).owed}`);
        }
        const account = await Account.findByPk(accountId, { transaction });
        if (!account) throw new ApiError(404, 'NOT_FOUND', 'Account not found');
        if (account.status !== ACCOUNT_STATUS.ACTIVE) throw invalidState('Account is inactive');

        const payment = await CustomerPayment.create({ billId, customerId, accountId, amountPaise, referenceId, screenshotKey: key }, { transaction });
        const after = serialize.payment(payment);
        await audit.record({ ...ctx, action: 'payment.submitted', entityType: 'customer_payment', entityId: payment.id, after }, transaction);
        const card = await Card.findByPk(bill.cardId, { transaction });
        await notifyAdmins({ type: 'payment.submitted', title: 'Payment to review', body: `${label(bill, card)}: ${after.amount}`, data: { screen: 'admin.payment', paymentId: payment.id, billId } }, transaction);
        return after;
      })
      .catch(paymentConflict);
  } catch (err) {
    await storage.remove(key).catch(() => {});
    throw err;
  }
}

async function list(query) {
  const { rows, count } = await CustomerPayment.findAndCountAll({
    where: { status: query.status },
    include: [
      { model: Account, as: 'account', attributes: ['id', 'name'] },
      {
        model: Bill,
        as: 'bill',
        include: [
          { model: Card, as: 'card', attributes: ['name', 'last4'] },
          { model: Customer, as: 'customer', attributes: ['userId', 'walletBalancePaise'], include: [{ model: User, as: 'user', attributes: ['name'] }] },
        ],
      },
    ],
    order: [...order(query.sort), ['id', 'ASC']],
    ...pageOptions(query),
  });
  return listResult(query, rows, count, serialize.adminPayment);
}

// Locks the payment, then its bill (then the customer, in wallet.record): the same order as proof review.
async function lockForReview(paymentId, transaction) {
  const payment = await CustomerPayment.findByPk(paymentId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!payment) throw new ApiError(404, 'NOT_FOUND', 'Payment not found');
  if (payment.status !== UNDER_REVIEW) throw invalidState(`Payment is already ${payment.status}`);
  const bill = await lockBill({ id: payment.billId }, transaction);
  return { payment, bill };
}

// One transaction: payment verified, wallet up by the payment, bill paid once nothing is owed,
// any extra used on the customer's other open bills (credit first), history, audit, notification.
function approve(paymentId, ctx) {
  return sequelize.transaction(async (transaction) => {
    const unlocked = await CustomerPayment.findByPk(paymentId, { attributes: ['customerId'], transaction });
    if (!unlocked) throw new ApiError(404, 'NOT_FOUND', 'Payment not found');
    await lockCustomer(unlocked.customerId, transaction);
    const { payment, bill } = await lockForReview(paymentId, transaction);
    const reviewedAt = new Date();

    await payment.update({ status: VERIFIED, reviewedBy: ctx.actor.id, reviewedAt }, { transaction });
    const entry = await wallet.record(
      { customerId: payment.customerId, billId: bill.id, type: wallet.TYPES.PAYMENT_RECEIVED, amountPaise: payment.amountPaise, customerPaymentId: payment.id },
      transaction
    );
    const from = bill.status;
    if (PAYABLE.includes(from) && (await stillOwed(bill, transaction)) === 0) {
      await bill.update({ status: PAID, paidAt: reviewedAt }, { transaction });
      await history(bill, from, ctx, null, transaction);
    }
    await applyCredit(payment.customerId, ctx, transaction);
    // The customer paid into this business account.
    const accountBalanceAfterPaise = await accounts.move(payment.accountId, payment.amountPaise, transaction);
    await audit.record(
      {
        ...ctx, action: 'payment.approved', entityType: 'customer_payment', entityId: payment.id,
        before: { status: UNDER_REVIEW, billStatus: from },
        after: { status: VERIFIED, billStatus: bill.status, walletEntryId: entry.id, walletAmountPaise: entry.amountPaise, walletBalanceAfterPaise: entry.balanceAfterPaise, accountId: payment.accountId, accountBalanceAfterPaise },
      },
      transaction
    );
    await notify(payment.customerId, { type: 'payment.approved', title: 'Payment verified', body: serialize.money('amount', payment.amountPaise).amount, data: { screen: 'customer.wallet', paymentId: payment.id, billId: bill.id } }, transaction);
    return { payment: serialize.adminPayment(payment), bill: await view(bill.id, transaction) };
  });
}

// A rejected payment is final; the bill stays due / overdue and the customer uploads a new one.
function reject(paymentId, reason, ctx) {
  return sequelize.transaction(async (transaction) => {
    const { payment, bill } = await lockForReview(paymentId, transaction);

    await payment.update({ status: REJECTED, rejectReason: reason, reviewedBy: ctx.actor.id, reviewedAt: new Date() }, { transaction });
    await audit.record(
      { ...ctx, action: 'payment.rejected', entityType: 'customer_payment', entityId: payment.id, before: { status: UNDER_REVIEW }, after: { status: REJECTED }, reason },
      transaction
    );
    await notify(payment.customerId, { type: 'payment.rejected', title: 'Payment rejected', body: reason, data: { screen: 'customer.pay', billId: bill.id } }, transaction);
    return { payment: serialize.adminPayment(payment), bill: await view(bill.id, transaction) };
  });
}

async function readScreenshot(paymentId) {
  const payment = await CustomerPayment.findByPk(paymentId, { attributes: ['id', 'screenshotKey'] });
  if (!payment) throw new ApiError(404, 'NOT_FOUND', 'Payment not found');
  return storage.read(payment.screenshotKey);
}

module.exports = { settings, stillOwed, applyCredit, lockCustomer, payScreen, readAccountQr, submit, list, approve, reject, readScreenshot };
