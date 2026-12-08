// Runs once before all tests: create the test database if missing, then apply migrations.
require('./env');
const path = require('path');
const { execFileSync } = require('child_process');
const { Client } = require('pg');

module.exports = async () => {
  const url = new URL(process.env.DATABASE_URL);
  const dbName = url.pathname.slice(1); // validated by env.js
  url.pathname = '/postgres';

  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!rowCount) await client.query(`CREATE DATABASE "${dbName}"`);
  await client.end();

  execFileSync(path.resolve(__dirname, '../node_modules/.bin/sequelize-cli'), ['db:migrate'], {
    cwd: path.resolve(__dirname, '..'),
    env: process.env,
    stdio: 'pipe',
  });
};
