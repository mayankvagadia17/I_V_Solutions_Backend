const fs = require('fs');
const path = require('path');
const { Sequelize, DataTypes } = require('sequelize');
const env = require('../config/env');
const config = require('../config/database')[env.NODE_ENV];

// App connections only (migrations run through sequelize-cli without these limits):
// no query runs past 15s, no transaction sits idle past 30s holding locks, and a request waits at most 10s for a free connection.
const sequelize = new Sequelize(env.DATABASE_URL, {
  ...config,
  dialectOptions: { statement_timeout: 15_000, idle_in_transaction_session_timeout: 30_000, application_name: 'i-v-solutions-api' },
  pool: { max: 10, min: 0, acquire: 10_000, idle: 10_000 },
});
const db = {};

// Loads every model file in this folder. No models yet: they come with migrations.
for (const file of fs.readdirSync(__dirname)) {
  if (file === 'index.js' || !file.endsWith('.js')) continue;
  const model = require(path.join(__dirname, file))(sequelize, DataTypes);
  db[model.name] = model;
}
for (const model of Object.values(db)) model.associate?.(db);

module.exports = { ...db, sequelize, Sequelize };
