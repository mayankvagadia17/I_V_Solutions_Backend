const path = require('path');
const Joi = require('joi');

require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().default(3000),
  DATABASE_URL: Joi.string().uri({ scheme: ['postgres', 'postgresql'] }).required(),
  JWT_SECRET: Joi.string().min(32).required(),
  JWT_EXPIRES_IN: Joi.string().default('7d'),
  FIREBASE_SERVICE_ACCOUNT_PATH: Joi.string().allow('').default(''),
  UPLOAD_DIR: Joi.string().default('uploads'),
  STORAGE_DRIVER: Joi.string().valid('local', 's3').default('local'),
  // s3: the Neon bucket (neon.ts) plus the AWS_* variables neon env pull writes.
  STORAGE_BUCKET: Joi.string().default('uploads'),
  AWS_ENDPOINT_URL_S3: Joi.string().uri().when('STORAGE_DRIVER', { is: 's3', then: Joi.required() }),
  AWS_ACCESS_KEY_ID: Joi.string().when('STORAGE_DRIVER', { is: 's3', then: Joi.required() }),
  AWS_SECRET_ACCESS_KEY: Joi.string().when('STORAGE_DRIVER', { is: 's3', then: Joi.required() }),
  AWS_REGION: Joi.string().when('STORAGE_DRIVER', { is: 's3', then: Joi.required() }),
  // Comma-separated browser origins allowed by CORS. Mobile apps send no Origin and are always allowed.
  CORS_ORIGINS: Joi.string().allow('').default(''),
  // Number of proxies in front of the app (0 = none). Needed for correct client IPs in rate limits.
  TRUST_PROXY: Joi.number().integer().min(0).default(0),
  // bcrypt cost. 12 in every real environment; tests may lower it for speed.
  BCRYPT_COST: Joi.number()
    .integer()
    .max(15)
    .default(12)
    .when('NODE_ENV', { is: 'test', then: Joi.number().min(4), otherwise: Joi.number().min(12) }),
  SIGNIN_RATE_LIMIT: Joi.number().integer().min(1).default(10), // per IP per 15 minutes
  API_RATE_LIMIT: Joi.number().integer().min(1).default(300), // per IP per minute
  // Decision 5: off, so a customer payment must equal what is still owed on the bill.
  PART_PAYMENTS_ENABLED: Joi.boolean().default(false),
  // Flat fee in rupees added to every new bill (total = bill + charge + fee). Existing bills keep theirs.
  BILL_FEE: Joi.number().min(0).precision(2).default(10),
  // Charge percent on a card the customer adds themselves. Admin-made cards keep the rate the admin sets.
  CUSTOMER_CARD_RATE: Joi.number().min(0).max(100).precision(2).default(1.5),
  // Scheduled jobs (section 9). Safe on every instance (advisory locks); set false to run them elsewhere.
  JOBS_ENABLED: Joi.boolean().default(true),
}).unknown(true);

const { value, error } = schema.validate(process.env, { abortEarly: false });

if (error) {
  // Fail fast: the app cannot run with a broken config.
  console.error(`Invalid environment configuration:\n  - ${error.details.map((d) => d.message).join('\n  - ')}`);
  console.error('Copy .env.example to .env and fill in the values.');
  process.exit(1);
}

module.exports = Object.freeze({
  ...value,
  corsOrigins: value.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
});
