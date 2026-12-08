const path = require('path');
const env = require('./env');
const logger = require('../utils/logger');

let messaging = null;
let tried = false;

// Lazy, so the app boots (and tests run) without Firebase. Decision 2: if the credentials are
// missing or broken, log once and return null (push is skipped), never crash.
function getMessaging() {
  if (tried) return messaging;
  tried = true;
  if (!env.FIREBASE_SERVICE_ACCOUNT_PATH) {
    logger.warn('FIREBASE_SERVICE_ACCOUNT_PATH is not set: push notifications are off (alerts are still saved)');
    return null;
  }
  try {
    const { initializeApp, cert } = require('firebase-admin/app');
    const { getMessaging: fcm } = require('firebase-admin/messaging');
    initializeApp({ credential: cert(require(path.resolve(env.FIREBASE_SERVICE_ACCOUNT_PATH))) });
    messaging = fcm();
    logger.info('Firebase initialised: push notifications are on');
  } catch (err) {
    logger.error({ err: { message: err.message } }, 'Firebase could not start: push notifications are off');
  }
  return messaging;
}

module.exports = { getMessaging };
