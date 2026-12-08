const { ACCOUNT_STATUS } = require('../utils/constants');

// Business bank / UPI account. balancePaise is typed in by the admin, never calculated.
module.exports = (sequelize, DataTypes) => {
  const Account = sequelize.define(
    'Account',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      name: { type: DataTypes.STRING(60), allowNull: false },
      holderName: { type: DataTypes.STRING(100), allowNull: false },
      bankName: DataTypes.STRING(60),
      accountLast4: DataTypes.CHAR(4),
      upiId: DataTypes.STRING(100),
      qrKey: DataTypes.STRING(200),
      balancePaise: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: ACCOUNT_STATUS.ACTIVE },
    },
    { tableName: 'accounts' }
  );

  Account.associate = (db) => {
    Account.hasMany(db.WorkerProof, { foreignKey: 'paidFromAccountId', as: 'proofs' });
    Account.hasMany(db.CustomerPayment, { foreignKey: 'accountId', as: 'payments' });
  };

  return Account;
};
