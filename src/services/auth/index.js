const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const { sequelize, User } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { ACCOUNT_STATUS } = require('../../utils/constants');
const audit = require('../audit');
const { toPublicUser } = require('../users/serialize');

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Compared against when the user can't sign in, so every failure costs the same time
// and the response never reveals whether the mobile number exists.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-0', env.BCRYPT_COST);

const invalidCredentials = () => new ApiError(401, 'INVALID_CREDENTIALS', 'Incorrect mobile number or password');
const unauthorized = (message) => new ApiError(401, 'UNAUTHORIZED', message);

function issueToken(user) {
  return jwt.sign({ role: user.role, tv: user.tokenVersion }, env.JWT_SECRET, {
    subject: user.id,
    expiresIn: env.JWT_EXPIRES_IN,
    algorithm: 'HS256',
  });
}

async function signIn(mobile, password) {
  const user = await User.scope('withPassword').findOne({ where: { mobile } });
  const now = new Date();
  const canTry = Boolean(user) && user.status === ACCOUNT_STATUS.ACTIVE && !(user.lockedUntil > now);
  const matches = await bcrypt.compare(password, canTry ? user.passwordHash : DUMMY_HASH);

  if (!canTry) throw invalidCredentials();
  if (!matches) {
    await recordFailedLogin(user.id);
    throw invalidCredentials();
  }

  await user.update({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: now });
  return { token: issueToken(user), user: toPublicUser(user) };
}

// Atomic counter: the 5th failure locks the account for 15 minutes and resets the count.
async function recordFailedLogin(userId) {
  await sequelize.transaction(async (transaction) => {
    const [[row]] = await sequelize.query(
      `UPDATE users SET
         failed_login_count = CASE WHEN failed_login_count + 1 >= :max THEN 0 ELSE failed_login_count + 1 END,
         locked_until = CASE WHEN failed_login_count + 1 >= :max THEN now() + make_interval(mins => :minutes) ELSE locked_until END,
         updated_at = now()
       WHERE id = :userId
       RETURNING failed_login_count = 0 AS "lockedNow", locked_until AS "lockedUntil"`,
      { replacements: { userId, max: MAX_FAILED_LOGINS, minutes: LOCK_MINUTES }, transaction }
    );
    if (row.lockedNow) {
      await audit.record(
        { actor: audit.SYSTEM, action: 'user.locked', entityType: 'user', entityId: userId, after: { lockedUntil: row.lockedUntil } },
        transaction
      );
    }
  });
}

// Used by the auth middleware on every request. The role and status come from the database,
// and the token's version must match, so password changes and deactivation revoke old tokens.
async function authenticate(token) {
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    throw unauthorized('Invalid or expired token');
  }
  if (!UUID.test(payload.sub || '')) throw unauthorized('Invalid or expired token');

  const user = await User.findByPk(payload.sub);
  if (!user || user.status !== ACCOUNT_STATUS.ACTIVE || user.tokenVersion !== payload.tv) {
    throw unauthorized('Session expired, please sign in again');
  }
  return user;
}

async function getMe(userId) {
  const user = await User.findByPk(userId);
  if (!user) throw new ApiError(404, 'NOT_FOUND', 'User not found');
  return toPublicUser(user);
}

// Revokes every existing token (token_version + 1). The app signs in again with the new password.
async function changePassword(userId, currentPassword, newPassword, ctx) {
  return sequelize.transaction(async (transaction) => {
    const user = await User.scope('withPassword').findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user) throw new ApiError(404, 'NOT_FOUND', 'User not found');
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw new ApiError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
    }
    if (await bcrypt.compare(newPassword, user.passwordHash)) {
      throw new ApiError(400, 'SAME_PASSWORD', 'New password must be different from the current one');
    }

    const before = { mustChangePassword: user.mustChangePassword, tokenVersion: user.tokenVersion };
    await user.update(
      {
        passwordHash: await bcrypt.hash(newPassword, env.BCRYPT_COST),
        mustChangePassword: false,
        tokenVersion: user.tokenVersion + 1,
      },
      { transaction }
    );
    await audit.record(
      { ...ctx, action: 'user.password_changed', entityType: 'user', entityId: user.id, before, after: { mustChangePassword: false, tokenVersion: user.tokenVersion } },
      transaction
    );
    return toPublicUser(user);
  });
}

// One row per device token. If another user signs in on the same device, the token moves to them.
async function registerDeviceToken(userId, token, platform) {
  await sequelize.query(
    `INSERT INTO device_tokens (user_id, token, platform)
     VALUES (:userId, :token, :platform)
     ON CONFLICT (token) DO UPDATE
       SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, last_seen_at = now(), updated_at = now()`,
    { replacements: { userId, token, platform } }
  );
  return { platform, registered: true };
}

module.exports = { signIn, authenticate, getMe, changePassword, registerDeviceToken, issueToken, MAX_FAILED_LOGINS, LOCK_MINUTES };
