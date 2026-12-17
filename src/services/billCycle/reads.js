// Bill lists and detail for admins and customers. Customer reads are always filtered by their own id.
const { Op } = require('sequelize');
const { User, Customer, Card, Bill, Account, WorkerProof, CustomerPayment, BillStatusHistory } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { BILL_STATUS } = require('../../utils/constants');
const { order, pageOptions, listResult, likeEscape } = require('../../utils/list');
const serialize = require('../../utils/serialize');
const { stillOwed } = require('./payments');

const SORT_COLUMNS = { total: 'totalPaise' };
const CARD = { model: Card, as: 'card', attributes: ['name', 'last4', 'holderName', 'holderMobile'] };
const CUSTOMER = { model: Customer, as: 'customer', attributes: ['userId'], include: [{ model: User, as: 'user', attributes: ['name', 'mobile'] }] };
const WORKER = { model: User, as: 'worker', attributes: ['id', 'name'] };

// "2026-12" → bank due dates in December 2026.
function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { [Op.gte]: `${month}-01`, [Op.lt]: `${next}-01` };
}

function filters(query) {
  return {
    ...(query.status && { status: query.status }),
    ...(query.customerId && { customerId: query.customerId }),
    ...(query.workerId && { workerId: query.workerId }),
    ...(query.cardId && { cardId: query.cardId }),
    ...(query.month && { bankDueDate: monthRange(query.month) }),
    // Bills left without a worker because none was active (they need "change worker").
    ...(query.unassigned && { status: BILL_STATUS.WITH_WORKER, workerId: null }),
    // Admin search: part of the customer's name, the start of their mobile, or the card's last 4 digits.
    // ponytail: '%name%' scans; add a pg_trgm index on users.name if bill lists get large.
    ...(query.search && {
      [Op.or]: [
        { '$customer.user.name$': { [Op.iLike]: `%${likeEscape(query.search)}%` } },
        { '$customer.user.mobile$': { [Op.like]: `${likeEscape(query.search)}%` } },
        { '$card.last4$': query.search },
      ],
    }),
  };
}

async function list(query, include, map, scope = {}) {
  const { rows, count } = await Bill.findAndCountAll({
    where: { ...filters(query), ...scope },
    include,
    order: [...order(query.sort, SORT_COLUMNS), ['id', 'ASC']],
    ...pageOptions(query),
  });
  return listResult(query, rows, count, map);
}

const adminList = (query) => list(query, [CARD, CUSTOMER, WORKER], serialize.bill);
const customerList = (customerId, query) => list(query, [CARD], serialize.customerBill, { customerId });

// Everything about one bill: task, every proof and payment (any status), and the status history.
async function adminDetail(billId) {
  const bill = await Bill.findByPk(billId, { include: [CARD, CUSTOMER, WORKER] });
  if (!bill) throw new ApiError(404, 'NOT_FOUND', 'Bill not found');

  const [proofs, payments, history, owed] = await Promise.all([
    WorkerProof.findAll({ where: { billId }, include: [WORKER, { model: Account, as: 'paidFromAccount', attributes: ['id', 'name'] }], order: [['createdAt', 'ASC']] }),
    CustomerPayment.findAll({ where: { billId }, include: [{ model: Account, as: 'account', attributes: ['id', 'name'] }], order: [['createdAt', 'ASC']] }),
    BillStatusHistory.findAll({ where: { billId }, include: [{ model: User, as: 'actor', attributes: ['id', 'name', 'role'] }], order: [['createdAt', 'ASC']] }),
    stillOwed(bill),
  ]);
  return {
    ...serialize.bill(bill),
    declineReason: bill.declineReason ?? null,
    ...serialize.money('amountToPay', owed),
    proofs: proofs.map(serialize.adminProof),
    payments: payments.map(serialize.adminPayment),
    history: history.map((h) => ({
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      actorType: h.actorType,
      actor: h.actor ? { id: h.actor.id, name: h.actor.name, role: h.actor.role } : null,
      reason: h.reason ?? null,
      createdAt: h.createdAt,
    })),
  };
}

async function customerDetail(customerId, billId) {
  const bill = await Bill.findOne({ where: { id: billId, customerId }, include: [CARD] });
  if (!bill) throw new ApiError(404, 'NOT_FOUND', 'Bill not found');
  const payments = await CustomerPayment.findAll({ where: { billId }, include: [{ model: Account, as: 'account', attributes: ['id', 'name'] }], order: [['createdAt', 'ASC']] });
  return { ...serialize.customerBill(bill), ...serialize.money('amountToPay', await stillOwed(bill)), payments: payments.map(serialize.payment) };
}

module.exports = { adminList, customerList, adminDetail, customerDetail };
