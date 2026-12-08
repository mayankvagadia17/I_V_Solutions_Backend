const bcrypt = require('bcrypt');
const { UniqueConstraintError } = require('sequelize');
const env = require('../../config/env');
const { sequelize, User, Customer, Bill } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { ROLES, ACCOUNT_STATUS, OPEN_TASK_STATUSES, ASSIGN_LOCK_ID } = require('../../utils/constants');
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
    if (user.role === ROLES.ADMIN) throw new ApiError(403, 'FORBIDDEN', 'Admin passwords are reset on the server: npm run admin:reset');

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

// Admin edits a worker's or customer's name, mobile or status. Never deletes: deactivating is the delete.
// Deactivating raises token_version, so the user's tokens stop working at once.
// A worker with open tasks cannot be deactivated (reassign them first).
async function updateUser(role, userId, changes, ctx) {
  try {
    return await sequelize.transaction(async (transaction) => {
      // Same lock as auto-assign: a worker cannot be picked for a bill while being deactivated.
      if (role === ROLES.WORKER && changes.status === ACCOUNT_STATUS.INACTIVE) {
        await sequelize.query('SELECT pg_advisory_xact_lock(:id)', { replacements: { id: ASSIGN_LOCK_ID }, transaction });
      }
      const user = await User.findOne({ where: { id: userId, role }, transaction, lock: transaction.LOCK.UPDATE });
      if (!user) throw new ApiError(404, 'NOT_FOUND', `${role === ROLES.WORKER ? 'Worker' : 'Customer'} not found`);

      const deactivating = changes.status === ACCOUNT_STATUS.INACTIVE && user.status !== ACCOUNT_STATUS.INACTIVE;
      if (deactivating && role === ROLES.WORKER) {
        const open = await Bill.count({ where: { workerId: user.id, taskStatus: OPEN_TASK_STATUSES }, transaction });
        if (open) throw new ApiError(409, 'WORKER_HAS_OPEN_TASKS', `Worker has ${open} open task(s); change their worker first`);
      }

      const before = toPublicUser(user);
      await user.update({ ...changes, ...(deactivating && { tokenVersion: user.tokenVersion + 1 }) }, { transaction });
      const after = toPublicUser(user);
      await audit.record({ ...ctx, action: `${role}.updated`, entityType: 'user', entityId: user.id, before, after }, transaction);
      return after;
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw new ApiError(409, 'MOBILE_TAKEN', 'This mobile number is already registered');
    throw err;
  }
}

module.exports = { createUser, resetPassword, updateUser };
