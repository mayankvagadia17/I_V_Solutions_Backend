const path = require('path');
const env = require('./env');
const logger = require('../utils/logger');

let messaging = null;

// Lazy so the app boots (and tests run) without Firebase credentials.
function getMessaging() {
  if (messaging || !env.FIREBASE_SERVICE_ACCOUNT_PATH) return messaging;
  const { initializeApp, cert } = require('firebase-admin/app');
  const { getMessaging: fcm } = require('firebase-admin/messaging');
  initializeApp({ credential: cert(require(path.resolve(env.FIREBASE_SERVICE_ACCOUNT_PATH))) });
  messaging = fcm();
  logger.info('Firebase initialised');
  return messaging;
}

module.exports = { getMessaging };
