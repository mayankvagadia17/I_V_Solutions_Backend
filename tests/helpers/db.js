const path = require('path');
const { execFileSync } = require('child_process');
const db = require('../../src/models');

const APP_TABLES = [
  'accounts', 'audit_logs', 'bill_status_history', 'bills', 'cards', 'customer_payments', 'customers',
  'device_tokens', 'idempotency_keys', 'notifications', 'users', 'wallet_entries', 'worker_proofs',
];

// TRUNCATE does not fire the append-only row triggers, so it can clear the ledger tables.
const resetDb = () => db.sequelize.query(`TRUNCATE ${APP_TABLES.join(', ')} CASCADE`);

const sequelizeCli = (...args) =>
  execFileSync(path.resolve(__dirname, '../../node_modules/.bin/sequelize-cli'), args, {
    cwd: path.resolve(__dirname, '../..'),
    env: process.env,
    stdio: 'pipe',
  });

module.exports = { db, APP_TABLES, resetDb, sequelizeCli };
