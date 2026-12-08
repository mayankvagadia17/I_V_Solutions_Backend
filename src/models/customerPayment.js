const { CUSTOMER_PAYMENT_STATUS } = require('../utils/constants');

module.exports = (sequelize, DataTypes) => {
  const CustomerPayment = sequelize.define(
    'CustomerPayment',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      billId: { type: DataTypes.UUID, allowNull: false },
      customerId: { type: DataTypes.UUID, allowNull: false },
      accountId: { type: DataTypes.UUID, allowNull: false },
      amountPaise: { type: DataTypes.BIGINT, allowNull: false },
      referenceId: { type: DataTypes.STRING(40), allowNull: false },
      screenshotKey: { type: DataTypes.STRING(200), allowNull: false },
      status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: CUSTOMER_PAYMENT_STATUS.UNDER_REVIEW },
      rejectReason: DataTypes.TEXT,
      reviewedBy: DataTypes.UUID,
      reviewedAt: DataTypes.DATE,
    },
    { tableName: 'customer_payments' }
  );

  CustomerPayment.associate = (db) => {
    CustomerPayment.belongsTo(db.Bill, { foreignKey: 'billId', as: 'bill' });
    CustomerPayment.belongsTo(db.Customer, { foreignKey: 'customerId', as: 'customer' });
    CustomerPayment.belongsTo(db.Account, { foreignKey: 'accountId', as: 'account' });
    CustomerPayment.belongsTo(db.User, { foreignKey: 'reviewedBy', as: 'reviewer' });
    CustomerPayment.hasOne(db.WalletEntry, { foreignKey: 'customerPaymentId', as: 'walletEntry' });
  };

  return CustomerPayment;
};
