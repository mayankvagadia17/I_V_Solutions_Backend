// Admin view of customers and their cards. Creating and editing the customer's user row is in services/users.
const { UniqueConstraintError } = require('sequelize');
const { sequelize, User, Customer, Card, Bill } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { ROLES, ACCOUNT_STATUS } = require('../../utils/constants');
const { percentToBps } = require('../../utils/money');
const { order, pageOptions, listResult, userSearch } = require('../../utils/list');
const serialize = require('../../utils/serialize');
const audit = require('../audit');

const RECENT_BILLS = 10;
const SORT_COLUMNS = { walletBalance: [{ model: Customer, as: 'customer' }, 'walletBalancePaise'] };

const summary = (u) => ({
  id: u.id,
  name: u.name,
  mobile: u.mobile,
  status: u.status,
  ...serialize.money('walletBalance', u.customer.walletBalancePaise), // − what the customer owes, + their credit
  lastLoginAt: u.lastLoginAt ?? null,
  createdAt: u.createdAt,
});

async function list(query) {
  const where = { role: ROLES.CUSTOMER, ...(query.status && { status: query.status }), ...userSearch(query.search) };
  const { rows, count } = await User.findAndCountAll({
    where,
    include: [{ model: Customer, as: 'customer', required: true }],
    order: [...order(query.sort, SORT_COLUMNS), ['id', 'ASC']],
    ...pageOptions(query),
  });
  return listResult(query, rows, count, summary);
}

async function get(customerId) {
  const user = await User.findOne({
    where: { id: customerId, role: ROLES.CUSTOMER },
    include: [{ model: Customer, as: 'customer', required: true, include: [{ model: Card, as: 'cards' }] }],
    order: [[{ model: Customer, as: 'customer' }, { model: Card, as: 'cards' }, 'createdAt', 'ASC']],
  });
  if (!user) throw new ApiError(404, 'NOT_FOUND', 'Customer not found');

  const bills = await Bill.findAll({
    where: { customerId },
    include: [{ model: Card, as: 'card', attributes: ['name', 'last4'] }],
    order: [['createdAt', 'DESC']],
    limit: RECENT_BILLS,
  });
  return { ...summary(user), cards: user.customer.cards.map(serialize.card), recentBills: bills.map(serialize.bill) };
}

const cardTaken = (err) => {
  if (err instanceof UniqueConstraintError) throw new ApiError(409, 'CARD_EXISTS', 'This customer already has a card with this name and last 4 digits');
  throw err;
};

// Only the name and last 4 digits are stored (validators reject anything longer).
async function addCard(customerId, { name, last4, chargePercent }, ctx) {
  return sequelize
    .transaction(async (transaction) => {
      const user = await User.findOne({ where: { id: customerId, role: ROLES.CUSTOMER }, transaction, lock: transaction.LOCK.SHARE });
      if (!user) throw new ApiError(404, 'NOT_FOUND', 'Customer not found');
      if (user.status !== ACCOUNT_STATUS.ACTIVE) throw new ApiError(409, 'INVALID_STATE', 'Customer is inactive');

      const card = await Card.create({ customerId, name, last4, chargeRateBps: percentToBps(chargePercent) }, { transaction });
      const after = serialize.card(card);
      await audit.record({ ...ctx, action: 'card.created', entityType: 'card', entityId: card.id, after }, transaction);
      return after;
    })
    .catch(cardTaken);
}

// A new charge percent applies to bills created afterwards: each bill keeps the rate it was created with.
async function updateCard(cardId, { chargePercent, ...changes }, ctx) {
  return sequelize
    .transaction(async (transaction) => {
      const card = await Card.findByPk(cardId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!card) throw new ApiError(404, 'NOT_FOUND', 'Card not found');

      const before = serialize.card(card);
      await card.update({ ...changes, ...(chargePercent !== undefined && { chargeRateBps: percentToBps(chargePercent) }) }, { transaction });
      const after = serialize.card(card);
      await audit.record({ ...ctx, action: 'card.updated', entityType: 'card', entityId: card.id, before, after }, transaction);
      return after;
    })
    .catch(cardTaken);
}

module.exports = { list, get, addCard, updateCard };
