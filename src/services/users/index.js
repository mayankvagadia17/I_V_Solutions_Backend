const bcrypt = require('bcrypt');
const { UniqueConstraintError } = require('sequelize');
const env = require('../../config/env');
const { sequelize, User, Customer } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { ROLES } = require('../../utils/constants');
const audit = require('../audit');
const { toPublicUser } = require('./serialize');

// ctx = { actor: { type, id }, requestId } — built by the controller from the request.

// Admin creates a worker or customer with a temporary password they must change at first sign-in.
async function createUser({ role, name, mobile, tempPassword }, ctx) {
  if (![ROLES.WORKER, ROLES.CUSTOMER].includes(role)) throw new Error(`createUser: unsupported role ${role}`);
  const passwordHash = await bcrypt.hash(tempPassword, env.BCRYPT_COST); // outside the transaction: it is slow

  try {
    return await sequelize.transaction(async (transaction) => {
      const user = await User.create({ role, name, mobile, passwordHash, mustChangePassword: true }, { transaction });
      if (role === ROLES.CUSTOMER) await Customer.create({ userId: user.id }, { transaction });
      const after = toPublicUser(user);
      await audit.record({ ...ctx, action: `${role}.created`, entityType: 'user', entityId: user.id, after }, transaction);
      return after;
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw new ApiError(409, 'MOBILE_TAKEN', 'This mobile number is already registered');
    throw err;
  }
}

// Forgot password: the admin sets a temporary password. Old tokens stop working, the lockout is cleared.
async function resetPassword(userId, tempPassword, ctx) {
  const passwordHash = await bcrypt.hash(tempPassword, env.BCRYPT_COST);

  return sequelize.transaction(async (transaction) => {
    const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user) throw new ApiError(404, 'NOT_FOUND', 'User not found');
    if (user.role === ROLES.ADMIN) throw new ApiError(403, 'FORBIDDEN', 'Admin passwords cannot be reset here');

    const pick = (u) => ({ mustChangePassword: u.mustChangePassword, tokenVersion: u.tokenVersion, lockedUntil: u.lockedUntil });
    const before = pick(user);
    await user.update(
      { passwordHash, mustChangePassword: true, tokenVersion: user.tokenVersion + 1, failedLoginCount: 0, lockedUntil: null },
      { transaction }
    );
    await audit.record(
      { ...ctx, action: 'user.password_reset', entityType: 'user', entityId: user.id, before, after: pick(user) },
      transaction
    );
    return toPublicUser(user);
  });
}

module.exports = { createUser, resetPassword };
