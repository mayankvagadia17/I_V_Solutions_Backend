const env = require('./config/env'); // first: fails fast on bad config
const logger = require('./utils/logger');
const { sequelize } = require('./models');
const app = require('./app');
const jobs = require('./jobs');
const push = require('./services/notification/push');

const SHUTDOWN_GRACE_MS = 10_000;

async function start() {
  await sequelize.authenticate();
  logger.info('Database connected');

  const server = app.listen(env.PORT, () => logger.info(`API listening on port ${env.PORT} (${env.NODE_ENV})`));
  // Slow or stalled clients cannot hold a connection: the whole request must arrive within 30s, headers within 20s.
  server.requestTimeout = 30_000;
  server.headersTimeout = 20_000;
  server.keepAliveTimeout = 65_000; // longer than a load balancer's 60s idle timeout, so it never reuses a closed socket
  const scheduler = env.JOBS_ENABLED ? jobs.start() : null;

  let stopping = false;
  // Stop accepting, let in-flight requests, jobs and pushes finish, then close the database.
  const shutdown = async (reason, code = 0) => {
    if (stopping) return;
    stopping = true;
    logger.info(`${reason}: shutting down`);
    setTimeout(() => {
      logger.error(`Forced shutdown after ${SHUTDOWN_GRACE_MS / 1000}s`);
      process.exit(1);
    }, SHUTDOWN_GRACE_MS).unref();

    const closed = new Promise((resolve) => server.close(resolve));
    server.closeIdleConnections(); // keep-alive sockets with no request in progress
    await Promise.all([closed, scheduler?.stop()]);
    await push.settled();
    await sequelize.close();
    logger.info('Shutdown complete');
    process.exit(code);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  // A bug that escapes every handler: log it and restart cleanly rather than run in an unknown state.
  process.on('unhandledRejection', (err) => {
    logger.fatal({ err }, 'Unhandled promise rejection');
    shutdown('unhandledRejection', 1);
  });
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'Uncaught exception');
    shutdown('uncaughtException', 1);
  });
}

start().catch((err) => {
  logger.fatal({ err }, 'Failed to start');
  process.exit(1);
});
