// Runs one scheduled job now, e.g. after downtime or to check it: npm run job -- markOverdue
// It takes the same advisory lock as the schedule, so it never runs alongside the scheduled one.
const { SCHEDULE, run } = require('../src/jobs');

const name = process.argv[2];
if (!SCHEDULE.some(([n]) => n === name)) {
  console.error(`Usage: npm run job -- <name>. Jobs: ${SCHEDULE.map(([n]) => n).join(', ')}`);
  process.exitCode = 1;
} else {
  run(name)
    .then((result) => {
      console.log(name, result);
      if (result.failed) process.exitCode = 1;
    })
    .finally(() => require('../src/models').sequelize.close());
}
