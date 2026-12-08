module.exports = (sequelize, DataTypes) => {
  const WorkerProof = sequelize.define(
    'WorkerProof',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      billId: { type: DataTypes.UUID, allowNull: false },
      workerId: { type: DataTypes.UUID, allowNull: false },
      paidFromAccountId: { type: DataTypes.UUID, allowNull: false },
      amountPaise: { type: DataTypes.BIGINT, allowNull: false },
      referenceId: { type: DataTypes.STRING(40), allowNull: false },
      paidAt: { type: DataTypes.DATE, allowNull: false },
      note: DataTypes.STRING(500),
      screenshotKey: { type: DataTypes.STRING(200), allowNull: false },
      status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'submitted' },
      rejectReason: DataTypes.TEXT,
      reviewedBy: DataTypes.UUID,
      reviewedAt: DataTypes.DATE,
    },
    { tableName: 'worker_proofs' }
  );

  WorkerProof.associate = (db) => {
    WorkerProof.belongsTo(db.Bill, { foreignKey: 'billId', as: 'bill' });
    WorkerProof.belongsTo(db.User, { foreignKey: 'workerId', as: 'worker' });
    WorkerProof.belongsTo(db.Account, { foreignKey: 'paidFromAccountId', as: 'paidFromAccount' });
    WorkerProof.belongsTo(db.User, { foreignKey: 'reviewedBy', as: 'reviewer' });
    WorkerProof.hasOne(db.WalletEntry, { foreignKey: 'workerProofId', as: 'walletEntry' });
  };

  return WorkerProof;
};
