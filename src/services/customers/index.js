// Admin view of customers and their cards. Creating and editing the customer's user row is in services/users.
const { Op, UniqueConstraintError } = require('sequelize');
const { sequelize, User, Customer, Card, Bill } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { ROLES, ACCOUNT_STATUS } = require('../../utils/constants');
const { percentToBps } = require('../../utils/money');
const { order, pageOptions, listResult, userSearch } = require('../../utils/list');
const serialize = require('../../utils/serialize');
const audit = require('../audit');
const env = require('../../config/env');
const { notifyAdmins } = require('../notification');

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
async function addCard(customerId, { name, last4, chargePercent, ...holder }, ctx) {
  return sequelize
    .transaction(async (transaction) => {
      const user = await User.findOne({ where: { id: customerId, role: ROLES.CUSTOMER }, transaction, lock: transaction.LOCK.SHARE });
      if (!user) throw new ApiError(404, 'NOT_FOUND', 'Customer not found');
      if (user.status !== ACCOUNT_STATUS.ACTIVE) throw new ApiError(409, 'INVALID_STATE', 'Customer is inactive');

      const card = await Card.create({ customerId, name, last4, ...holder, chargeRateBps: percentToBps(chargePercent) }, { transaction });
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

const toAdmins = (type, title, body, customerId, transaction) =>
  notifyAdmins({ type, title, body, data: { screen: 'admin.customer', customerId } }, transaction);

// Customer's new card: active at once, at the default rate, audited, admins told. Inside the caller's transaction.
// A worker may add one on the customer's behalf (while adding a bill for them); the alert says so.
async function createOwnCard(customerId, input, ctx, transaction) {
  const user = await User.findByPk(customerId, { attributes: ['name'], transaction });
  const card = await Card.create({ customerId, ...input, chargeRateBps: percentToBps(env.CUSTOMER_CARD_RATE) }, { transaction });
  await audit.record({ ...ctx, action: 'card.created', entityType: 'card', entityId: card.id, after: serialize.card(card) }, transaction);
  const byWorker = ctx.actor.type === ROLES.WORKER;
  await toAdmins(
    byWorker ? 'card.added_by_worker' : 'card.added_by_customer',
    byWorker ? 'Worker added a card for a customer' : 'Customer added a card',
    `${user.name}: ${card.name} ••${card.last4}`,
    customerId,
    transaction
  );
  return card;
}

// A card typed on a new bill: the customer's card with the same bank name (any case) and last 4, else a new one.
// The holder details of an existing card are kept.
async function findOrCreateOwnCard(customerId, input, ctx, transaction) {
  const existing = await Card.findOne({
    where: { customerId, last4: input.last4, [Op.and]: sequelize.where(sequelize.fn('lower', sequelize.col('name')), input.name.toLowerCase()) },
    transaction,
    lock: transaction.LOCK.SHARE,
  });
  return existing ?? createOwnCard(customerId, input, ctx, transaction);
}

async function addOwnCard(customerId, input, ctx) {
  return sequelize
    .transaction(async (transaction) => serialize.card(await createOwnCard(customerId, input, ctx, transaction)))
    .catch(cardTaken);
}

// Customer deactivates their own card. Open bills on it carry on; no new bills. Only an admin reactivates.
async function deactivateOwnCard(customerId, cardId, ctx) {
  return sequelize.transaction(async (transaction) => {
    const card = await Card.findOne({ where: { id: cardId, customerId }, transaction, lock: transaction.LOCK.UPDATE });
    if (!card) throw new ApiError(404, 'NOT_FOUND', 'Card not found');
    if (card.status !== ACCOUNT_STATUS.ACTIVE) throw new ApiError(409, 'INVALID_STATE', 'Card is already inactive');
    const before = serialize.card(card);
    await card.update({ status: ACCOUNT_STATUS.INACTIVE }, { transaction });
    const after = serialize.card(card);
    await audit.record({ ...ctx, action: 'card.updated', entityType: 'card', entityId: card.id, before, after }, transaction);
    const user = await User.findByPk(customerId, { attributes: ['name'], transaction });
    await toAdmins('card.deactivated_by_customer', 'Customer deactivated a card', `${user.name}: ${card.name} ••${card.last4}`, customerId, transaction);
    return after;
  });
}

// Worker: active customers (to add a bill for, and their wallet), with their active cards. Name and mobile only.
async function listForWorker(query) {
  const { rows, count } = await User.findAndCountAll({
    where: { role: ROLES.CUSTOMER, status: ACCOUNT_STATUS.ACTIVE, ...userSearch(query.search) },
    attributes: ['id', 'name', 'mobile'],
    include: [{ model: Customer, as: 'customer', required: true, attributes: ['userId', 'walletBalancePaise'], include: [{ model: Card, as: 'cards', required: false, where: { status: ACCOUNT_STATUS.ACTIVE } }] }],
    order: [...order(query.sort), ['id', 'ASC']],
    distinct: true,
    ...pageOptions(query),
  });
  return listResult(query, rows, count, (u) => ({
    id: u.id,
    name: u.name,
    mobile: u.mobile,
    ...serialize.money('walletBalance', u.customer.walletBalancePaise), // − owes, + credit
    cards: u.customer.cards.map(serialize.card),
  }));
}

module.exports = { list, get, listForWorker, addCard, updateCard, addOwnCard, findOrCreateOwnCard, deactivateOwnCard, cardTaken };
