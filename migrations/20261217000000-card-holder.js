'use strict';

// Card holder name and mobile: required when the customer adds a card, optional for the admin.
// The holder may be someone other than the customer (a family member's card). Existing cards stay empty.
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(`
      ALTER TABLE cards ADD COLUMN holder_name VARCHAR(60), ADD COLUMN holder_mobile VARCHAR(10)
        CONSTRAINT cards_holder_mobile_check CHECK (holder_mobile ~ '^[6-9][0-9]{9}$');`),
  down: (queryInterface) => queryInterface.sequelize.query('ALTER TABLE cards DROP COLUMN holder_name, DROP COLUMN holder_mobile;'),
};
