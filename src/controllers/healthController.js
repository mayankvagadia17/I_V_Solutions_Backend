const { sequelize } = require('../models');

// Liveness: the process is up and serving. No database call, so a database outage does not get the API restarted.
function health(req, res) {
  res.json({ status: 'ok', uptime: Math.round(process.uptime()) });
}

// Readiness: send traffic here only if the database answers.
async function ready(req, res) {
  try {
    await sequelize.query('SELECT 1');
    res.json({ status: 'ready', db: 'up' });
  } catch (err) {
    req.log.warn({ err: err.message }, 'Readiness check: database unreachable');
    res.status(503).json({ status: 'not_ready', db: 'down' });
  }
}

module.exports = { health, ready };
