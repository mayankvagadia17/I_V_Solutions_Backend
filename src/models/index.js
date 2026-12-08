const fs = require('fs');
const path = require('path');
const { Sequelize, DataTypes } = require('sequelize');
const env = require('../config/env');
const config = require('../config/database')[env.NODE_ENV];

const sequelize = new Sequelize(env.DATABASE_URL, config);
const db = {};

// Loads every model file in this folder. No models yet: they come with migrations.
for (const file of fs.readdirSync(__dirname)) {
  if (file === 'index.js' || !file.endsWith('.js')) continue;
  const model = require(path.join(__dirname, file))(sequelize, DataTypes);
  db[model.name] = model;
}
for (const model of Object.values(db)) model.associate?.(db);

module.exports = { ...db, sequelize, Sequelize };
