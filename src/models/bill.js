const { BILL_STATUS } = require('../utils/constants');

// The worker task lives on the bill: workerId + taskStatus.
module.exports = (sequelize, DataTypes) => {
  const Bill = sequelize.define(
    'Bill',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      customerId: { type: DataTypes.UUID, allowNull: false },
      cardId: { type: DataTypes.UUID, allowNull: false },
      workerId: DataTypes.UUID,
      amountPaise: { type: DataTypes.BIGINT, allowNull: false },
      chargeRateBps: { type: DataTypes.INTEGER, allowNull: false },
      chargePaise: { type: DataTypes.BIGINT, allowNull: false },
      // Flat fee per bill (BILL_FEE when the bill was created).
      feePaise: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      totalPaise: { type: DataTypes.BIGINT, allowNull: false },
      // Wallet credit (an earlier overpayment) used to pay this bill.
      creditAppliedPaise: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      bankDueDate: { type: DataTypes.DATEONLY, allowNull: false },
      repayDueDate: { type: DataTypes.DATEONLY, allowNull: false },
      status: { type: DataTypes.STRING(24), allowNull: false, defaultValue: BILL_STATUS.WAITING_FOR_APPROVAL },
      taskStatus: DataTypes.STRING(12),
      declineReason: DataTypes.TEXT,
      createdBy: { type: DataTypes.UUID, allowNull: false },
      approvedAt: DataTypes.DATE,
      assignedAt: DataTypes.DATE,
      proofApprovedAt: DataTypes.DATE,
      paidAt: DataTypes.DATE,
    },
    { tableName: 'bills' }
  );

  Bill.associate = (db) => {
    Bill.belongsTo(db.Customer, { foreignKey: 'customerId', as: 'customer' });
    Bill.belongsTo(db.Card, { foreignKey: 'cardId', as: 'card' });
    Bill.belongsTo(db.User, { foreignKey: 'workerId', as: 'worker' });
    Bill.belongsTo(db.User, { foreignKey: 'createdBy', as: 'creator' });
    Bill.hasMany(db.BillStatusHistory, { foreignKey: 'billId', as: 'history' });
    Bill.hasMany(db.WorkerProof, { foreignKey: 'billId', as: 'proofs' });
    Bill.hasMany(db.CustomerPayment, { foreignKey: 'billId', as: 'payments' });
    Bill.hasMany(db.WalletEntry, { foreignKey: 'billId', as: 'walletEntries' });
  };

  return Bill;
};
