const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const { rateLimit } = require('express-rate-limit');
const pinoHttp = require('pino-http');
const { randomUUID } = require('crypto');
const env = require('./config/env');
const logger = require('./utils/logger');
const routes = require('./routes');
const notFound = require('./middlewares/notFound');
const errorHandler = require('./middlewares/errorHandler');

const REQUEST_ID = /^[A-Za-z0-9-]{1,64}$/;
const PROBES = ['/api/v1/health', '/api/v1/ready']; // load balancer checks: not rate limited, not logged
const isProbe = (req) => PROBES.includes(req.originalUrl);

// ponytail: in-memory rate-limit counters are per instance; use a shared store (Redis) when running several.
const limiter = (windowMs, limit) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: isProbe,
    message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests, try again later' } },
  });

// Mobile apps send no Origin header and are always allowed; browsers only from CORS_ORIGINS.
const corsOptions = {
  origin: (origin, cb) => cb(null, !origin || env.corsOrigins.includes(origin)),
  allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
  exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed'],
};

function createApp({ signInLimit = env.SIGNIN_RATE_LIMIT, apiLimit = env.API_RATE_LIMIT } = {}) {
  const app = express();
  if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY);

  app.use(helmet());
  app.use(cors(corsOptions));
  app.use(compression());
  app.use(express.json({ limit: '100kb' }));
  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: isProbe },
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id = REQUEST_ID.test(incoming || '') ? incoming : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
    })
  );

  app.use('/api/v1/auth/sign-in', limiter(15 * 60 * 1000, signInLimit)); // strict
  app.use('/api/v1', limiter(60 * 1000, apiLimit)); // moderate

  app.use('/api/v1', routes);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = createApp();
module.exports.createApp = createApp;
