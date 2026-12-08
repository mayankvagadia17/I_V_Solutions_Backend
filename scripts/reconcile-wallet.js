// Checks that every customer's stored wallet balance equals the sum of their wallet entries.
// Usage: npm run wallet:reconcile   (exit code 1 if anything is off)

async function findWalletMismatches(sequelize) {
  const [rows] = await sequelize.query(`
    SELECT c.user_id AS "customerId",
           c.wallet_balance_paise AS "storedPaise",
           COALESCE(SUM(w.amount_paise), 0)::bigint AS "ledgerPaise"
    FROM customers c
    LEFT JOIN wallet_entries w ON w.customer_id = c.user_id
    GROUP BY c.user_id, c.wallet_balance_paise
    HAVING c.wallet_balance_paise <> COALESCE(SUM(w.amount_paise), 0)
    ORDER BY c.user_id`);
  return rows;
}

module.exports = { findWalletMismatches };

if (require.main === module) {
  const { sequelize } = require('../src/models');
  findWalletMismatches(sequelize)
    .then((rows) => {
      if (rows.length) {
        console.error(`Wallet mismatch for ${rows.length} customer(s):`);
        console.table(rows);
        process.exitCode = 1;
      } else {
        console.log('Wallets reconciled: every balance equals the sum of its entries.');
      }
    })
    .catch((err) => {
      console.error('Reconciliation failed:', err.message);
      process.exitCode = 1;
    })
    .finally(() => sequelize.close());
}
