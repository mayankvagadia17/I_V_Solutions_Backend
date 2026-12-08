const pino = require('pino');
const env = require('../config/env');

// Never log secrets: these paths are replaced with [REDACTED] wherever they appear.
const redact = [
  'req.headers.authorization',
  'req.headers.cookie',
  '*.password',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.cardNumber',
  '*.cvv',
];

module.exports = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact,
  transport: env.NODE_ENV === 'development' ? { target: 'pino-pretty' } : undefined,
});
