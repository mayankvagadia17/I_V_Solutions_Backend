const { ACCOUNT_STATUS } = require('../utils/constants');

// Only the card's name and last 4 digits are ever stored, plus who holds it (name, mobile).
module.exports = (sequelize, DataTypes) => {
  const Card = sequelize.define(
    'Card',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      customerId: { type: DataTypes.UUID, allowNull: false },
      name: { type: DataTypes.STRING(60), allowNull: false },
      last4: { type: DataTypes.CHAR(4), allowNull: false, validate: { is: /^[0-9]{4}$/ } },
      chargeRateBps: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 0, max: 10000 } },
      holderName: { type: DataTypes.STRING(60) },
      holderMobile: { type: DataTypes.STRING(10) },
      status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: ACCOUNT_STATUS.ACTIVE },
    },
    { tableName: 'cards' }
  );

  Card.associate = (db) => {
    Card.belongsTo(db.Customer, { foreignKey: 'customerId', as: 'customer' });
    Card.hasMany(db.Bill, { foreignKey: 'cardId', as: 'bills' });
  };

  return Card;
};
