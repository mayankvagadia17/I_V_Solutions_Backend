module.exports = (sequelize, DataTypes) => {
  const Customer = sequelize.define(
    'Customer',
    {
      userId: { type: DataTypes.UUID, primaryKey: true },
      walletBalancePaise: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
    },
    { tableName: 'customers' }
  );

  Customer.associate = (db) => {
    Customer.belongsTo(db.User, { foreignKey: 'userId', as: 'user' });
    Customer.hasMany(db.Card, { foreignKey: 'customerId', as: 'cards' });
    Customer.hasMany(db.Bill, { foreignKey: 'customerId', as: 'bills' });
    Customer.hasMany(db.CustomerPayment, { foreignKey: 'customerId', as: 'payments' });
    Customer.hasMany(db.WalletEntry, { foreignKey: 'customerId', as: 'walletEntries' });
  };

  return Customer;
};
