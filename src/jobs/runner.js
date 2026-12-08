// Runs one job in one transaction holding a Postgres advisory lock, so with several API instances
// each job runs once: the others find the lock taken and skip. Never throws (a cron tick must not crash).
const { QueryTypes } = require('sequelize');
const { sequelize } = require('../models');
const logger = require('../utils/logger');

// Job locks use the two-key form (namespace, hashtext(name)), a separate key space from ASSIGN_LOCK_ID.
const JOB_LOCK_NAMESPACE = 7302;

async function runJob(name, fn, { now = new Date() } = {}) {
  const started = Date.now();
  try {
    const result = await sequelize.transaction(async (transaction) => {
      const [{ locked }] = await sequelize.query('SELECT pg_try_advisory_xact_lock(:ns, hashtext(:name)) AS locked', {
        replacements: { ns: JOB_LOCK_NAMESPACE, name },
        type: QueryTypes.SELECT,
        transaction,
      });
      if (!locked) return { skipped: true };
      return fn({ now, transaction });
    });
    logger.info({ job: name, ms: Date.now() - started, ...result }, result.skipped ? 'Job skipped: running elsewhere' : 'Job done');
    return result;
  } catch (err) {
    logger.error({ job: name, err: { message: err.message } }, 'Job failed');
    return { failed: true, error: err.message };
  }
}

module.exports = { runJob, JOB_LOCK_NAMESPACE };
