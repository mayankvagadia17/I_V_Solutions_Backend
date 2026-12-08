// The one notification service (section 8): save the alert inside the caller's transaction, so it commits
// with the change, then push it to the user's phones once the transaction has committed.
const { User, Notification } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { order, pageOptions, listResult } = require('../../utils/list');
const serialize = require('../../utils/serialize');
const push = require('./push');
const { ROLES, ACCOUNT_STATUS } = require('../../utils/constants');

// to: one user id or an array. data.screen tells the app which screen to open.
async function notify(to, { type, title, body = '', data = {} }, transaction) {
  if (!transaction) throw new Error('notify must run inside the caller transaction');
  const ids = [...new Set([].concat(to).filter(Boolean))];
  if (!ids.length) return [];
  const rows = await Notification.bulkCreate(ids.map((userId) => ({ userId, type, title, body, data })), { transaction });
  push.afterCommit(transaction, rows);
  return rows;
}

async function notifyAdmins(message, transaction) {
  const admins = await User.findAll({ where: { role: ROLES.ADMIN, status: ACCOUNT_STATUS.ACTIVE }, attributes: ['id'], transaction });
  return notify(admins.map((a) => a.id), message, transaction);
}

// The signed-in user's own alerts, newest first, plus how many are unread.
async function list(userId, query) {
  const where = { userId, ...(query.unread && { readAt: null }) };
  const [{ rows, count }, unreadCount] = await Promise.all([
    Notification.findAndCountAll({ where, order: [...order(query.sort), ['id', 'DESC']], ...pageOptions(query) }),
    Notification.count({ where: { userId, readAt: null } }),
  ]);
  return { ...listResult(query, rows, count, serialize.notification), unreadCount };
}

// Marking an alert read twice keeps the first time. Another user's alert is a 404.
async function markRead(userId, id) {
  const n = await Notification.findOne({ where: { id, userId } });
  if (!n) throw new ApiError(404, 'NOT_FOUND', 'Alert not found');
  if (!n.readAt) await n.update({ readAt: new Date() });
  return serialize.notification(n);
}

async function markAllRead(userId) {
  const [updated] = await Notification.update({ readAt: new Date() }, { where: { userId, readAt: null } });
  return { updated };
}

module.exports = { notify, notifyAdmins, list, markRead, markAllRead };
