// Schedules the jobs with node-cron in India time (section 9). Each run goes through runJob:
// one transaction, one advisory lock, so several API instances never run a job twice.
const cron = require('node-cron');
const { BUSINESS_TZ } = require('../utils/constants');
const logger = require('../utils/logger');
const { runJob } = require('./runner');
const tasks = require('./tasks');

// [name, cron expression (Asia/Kolkata)]. Mark overdue runs first so the 09:00 and 10:00 jobs see today's overdue bills.
const SCHEDULE = [
  ['markOverdue', '5 0 * * *'],
  ['cleanIdempotencyKeys', '0 3 * * *'],
  ['bankDueToday', '0 8 * * *'],
  ['repayReminders', '0 9 * * *'],
  ['adminOverdueSummary', '0 9 * * *'],
  ['overduePush', '0 10 * * *'],
  ['monthlyBillReminder', '0 10 1 * *'],
];

const run = (name, opts) => runJob(name, tasks[name], opts);

function start() {
  const scheduled = SCHEDULE.map(([name, expr]) => cron.schedule(expr, () => run(name), { name, timezone: BUSINESS_TZ, noOverlap: true }));
  logger.info({ jobs: SCHEDULE.map(([name, expr]) => `${name} @ ${expr}`) }, `Scheduled ${scheduled.length} jobs (${BUSINESS_TZ})`);
  return { stop: () => Promise.all(scheduled.map((t) => t.stop())) };
}

module.exports = { SCHEDULE, run, start };
