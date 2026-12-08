// Saves in-app notifications inside the caller's transaction, so they commit with the change.
// ponytail: rows only for now; Phase 8 adds the FCM push after commit.
const { User, Notification } = require('../../models');
const { ROLES, ACCOUNT_STATUS } = require('../../utils/constants');

// to: one user id or an array. data.screen tells the app which screen to open.
async function notify(to, { type, title, body = '', data = {} }, transaction) {
  if (!transaction) throw new Error('notify must run inside the caller transaction');
  const ids = [...new Set([].concat(to).filter(Boolean))];
  if (!ids.length) return [];
  return Notification.bulkCreate(ids.map((userId) => ({ userId, type, title, body, data })), { transaction });
}

async function notifyAdmins(message, transaction) {
  const admins = await User.findAll({ where: { role: ROLES.ADMIN, status: ACCOUNT_STATUS.ACTIVE }, attributes: ['id'], transaction });
  return notify(admins.map((a) => a.id), message, transaction);
}

module.exports = { notify, notifyAdmins };
