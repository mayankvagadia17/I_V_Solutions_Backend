// The wallet ledger. Append-only (DB trigger): amountPaise is signed, − raises what the customer owes, + lowers it (or adds credit).
module.exports = (sequelize, DataTypes) => {
  const WalletEntry = sequelize.define(
    'WalletEntry',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      customerId: { type: DataTypes.UUID, allowNull: false },
      billId: { type: DataTypes.UUID, allowNull: false },
      type: { type: DataTypes.STRING(20), allowNull: false },
      amountPaise: { type: DataTypes.BIGINT, allowNull: false },
      balanceAfterPaise: { type: DataTypes.BIGINT, allowNull: false },
      workerProofId: DataTypes.UUID,
      customerPaymentId: DataTypes.UUID,
    },
    { tableName: 'wallet_entries', updatedAt: false }
  );

  WalletEntry.associate = (db) => {
    WalletEntry.belongsTo(db.Customer, { foreignKey: 'customerId', as: 'customer' });
    WalletEntry.belongsTo(db.Bill, { foreignKey: 'billId', as: 'bill' });
    WalletEntry.belongsTo(db.WorkerProof, { foreignKey: 'workerProofId', as: 'workerProof' });
    WalletEntry.belongsTo(db.CustomerPayment, { foreignKey: 'customerPaymentId', as: 'customerPayment' });
  };

  return WalletEntry;
};
