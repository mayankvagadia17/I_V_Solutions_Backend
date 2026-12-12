'use strict';

// A flat fee on every bill (₹10 by default, BILL_FEE): total = amount + charge + fee.
// Stored per bill like the charge rate, so a later change of the setting never alters existing bills
// (they keep fee 0).
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
ALTER TABLE bills ADD COLUMN fee_paise bigint NOT NULL DEFAULT 0 CHECK (fee_paise >= 0);
ALTER TABLE bills DROP CONSTRAINT bills_total_chk;
ALTER TABLE bills ADD CONSTRAINT bills_total_chk CHECK (total_paise = amount_paise + charge_paise + fee_paise);
`),
  down: (queryInterface) =>
    queryInterface.sequelize.query(`
ALTER TABLE bills DROP CONSTRAINT bills_total_chk;
ALTER TABLE bills ADD CONSTRAINT bills_total_chk CHECK (total_paise = amount_paise + charge_paise);
ALTER TABLE bills DROP COLUMN fee_paise;
`),
};
