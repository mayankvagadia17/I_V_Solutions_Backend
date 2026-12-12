'use strict';

// Account balances now move with approved money: − when a card bill paid from the account is approved,
// + when a customer payment into it is approved. The admin's typed balance may be out of date, so a
// balance may go below 0 (the admin corrects it) rather than block an approval.
module.exports = {
  up: (queryInterface) => queryInterface.sequelize.query('ALTER TABLE accounts DROP CONSTRAINT accounts_balance_paise_check;'),
  down: (queryInterface) =>
    queryInterface.sequelize.query('ALTER TABLE accounts ADD CONSTRAINT accounts_balance_paise_check CHECK (balance_paise >= 0);'),
};
