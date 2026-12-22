// Loaded before every test file and by globalSetup: points everything at the separate test database.
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://localhost:5432/i_v_solutions_test';
process.env.JWT_SECRET ||= 'test-secret-that-is-at-least-32-characters-long';
process.env.SEED_PASSWORD ||= 'test-seed-password';
process.env.STORAGE_DRIVER = 'local'; // tests never touch the Neon bucket
process.env.BCRYPT_COST = '4'; // fast hashes in tests; real environments require 12
process.env.SIGNIN_RATE_LIMIT = '10000'; // the rate-limit test builds its own app with a low limit
process.env.API_RATE_LIMIT = '10000';
process.env.CORS_ORIGINS = 'https://admin.ivsolutions.test';

// Tests truncate tables: never let them near a non-test database.
const dbName = new URL(process.env.DATABASE_URL).pathname.slice(1);
if (!/^[a-z0-9_]+_test$/.test(dbName)) {
  throw new Error(`Refusing to run tests against "${dbName}": the database name must end in _test`);
}

// Uploads from tests go to a throwaway folder, never the project's uploads/.
process.env.UPLOAD_DIR = require('path').join(require('os').tmpdir(), 'i-v-solutions-test-uploads');
