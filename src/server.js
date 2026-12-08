const env = require('./config/env'); // first: fails fast on bad config
const logger = require('./utils/logger');
const { sequelize } = require('./models');
const app = require('./app');
const jobs = require('./jobs');

async function start() {
  await sequelize.authenticate();
  logger.info('Database connected');

  const server = app.listen(env.PORT, () => logger.info(`API listening on port ${env.PORT} (${env.NODE_ENV})`));
  const scheduler = env.JOBS_ENABLED ? jobs.start() : null;

  const shutdown = (signal) => {
    logger.info(`${signal} received, shutting down`);
    scheduler?.stop();
    server.close(async () => {
      await sequelize.close();
      logger.info('Shutdown complete');
      process.exit(0);
    });
    setTimeout(() => {
      logger.error('Forced shutdown after 10s');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch((err) => {
  logger.fatal({ err }, 'Failed to start');
  process.exit(1);
});
