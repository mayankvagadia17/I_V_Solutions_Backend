// Sends saved notifications to the users' phones through Firebase Cloud Messaging.
// Runs after the business transaction has committed and never throws: a failed push must not fail
// the request (the alert is already saved and shows in the app's alerts list).
const { Op } = require('sequelize');
const firebase = require('../../config/firebase');
const { User, DeviceToken } = require('../../models');
const { ACCOUNT_STATUS } = require('../../utils/constants');
const logger = require('../../utils/logger');

// Firebase says these tokens will never work again (app uninstalled, token rotated): delete them.
const DEAD_TOKEN_CODES = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);

// FCM data values must be strings. data.screen tells the app which screen to open.
const dataOf = (n) =>
  Object.fromEntries(
    Object.entries({ ...n.data, type: n.type, notificationId: n.id }).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])
  );

async function send(notifications) {
  try {
    const messaging = firebase.getMessaging();
    if (!messaging || !notifications.length) return { sent: 0, failed: 0, removed: 0 };

    // Only active users' devices: a deactivated user gets nothing.
    const tokens = await DeviceToken.findAll({
      where: { userId: { [Op.in]: [...new Set(notifications.map((n) => n.userId))] } },
      include: [{ model: User, as: 'user', attributes: [], where: { status: ACCOUNT_STATUS.ACTIVE } }],
      attributes: ['userId', 'token'],
    });

    let sent = 0;
    let failed = 0;
    const dead = [];
    for (const n of notifications) {
      const userTokens = tokens.filter((t) => t.userId === n.userId).map((t) => t.token);
      if (!userTokens.length) continue;
      const res = await messaging.sendEachForMulticast({
        tokens: userTokens,
        notification: { title: n.title, ...(n.body && { body: n.body }) },
        data: dataOf(n),
        android: { priority: 'high' },
        apns: { payload: { aps: { sound: 'default' } } },
      });
      sent += res.successCount;
      failed += res.failureCount;
      res.responses.forEach((r, i) => {
        if (!r.success && DEAD_TOKEN_CODES.has(r.error?.code)) dead.push(userTokens[i]);
      });
    }

    if (dead.length) await DeviceToken.destroy({ where: { token: dead } });
    if (failed) logger.warn({ sent, failed, removed: dead.length }, 'Some push notifications failed');
    return { sent, failed, removed: dead.length };
  } catch (err) {
    logger.error({ err: { message: err.message, code: err.code } }, 'Push notifications failed');
    return { sent: 0, failed: notifications.length, removed: 0, error: err.message };
  }
}

// Pushes still being sent. Tests wait on them; graceful shutdown (Phase 10) can too.
const inFlight = new Set();

// Queue a push to run once the transaction commits. Not awaited by the request: a slow or failing
// Firebase never delays or fails it. Nothing is sent if the transaction rolls back.
function afterCommit(transaction, notifications) {
  transaction.afterCommit(() => {
    const p = send(notifications).finally(() => inFlight.delete(p));
    inFlight.add(p);
  });
}

const settled = () => Promise.allSettled([...inFlight]);

module.exports = { send, afterCommit, settled, DEAD_TOKEN_CODES };
