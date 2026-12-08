const { sequelize } = require('../models');

async function health(req, res) {
  let db = 'up';
  try {
    await sequelize.authenticate();
  } catch (err) {
    req.log.warn({ err: err.message }, 'Health check: database unreachable');
    db = 'down';
  }
  res.status(db === 'up' ? 200 : 503).json({
    status: db === 'up' ? 'ok' : 'degraded',
    uptime: Math.round(process.uptime()),
    db,
  });
}

module.exports = { health };
