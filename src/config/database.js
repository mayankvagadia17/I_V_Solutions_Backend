// Read by both sequelize-cli (via .sequelizerc) and src/models/index.js.
require('./env'); // validates DATABASE_URL before anything connects

// bigint (paise) and COUNT(*) come back as JS numbers instead of strings.
// Exact up to 2^53 paise (~₹90 lakh crore), far beyond any bill.
require('pg').defaults.parseInt8 = true;

const config = {
  use_env_variable: 'DATABASE_URL',
  dialect: 'postgres',
  logging: false,
  define: { underscored: true }, // camelCase attributes ↔ snake_case columns
};

module.exports = { development: config, test: config, production: config };
