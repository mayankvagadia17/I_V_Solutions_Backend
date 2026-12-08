module.exports = (sequelize, DataTypes) => {
  const BillStatusHistory = sequelize.define(
    'BillStatusHistory',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      billId: { type: DataTypes.UUID, allowNull: false },
      fromStatus: DataTypes.STRING(24),
      toStatus: { type: DataTypes.STRING(24), allowNull: false },
      actorType: { type: DataTypes.STRING(10), allowNull: false },
      actorId: DataTypes.UUID,
      reason: DataTypes.TEXT,
    },
    { tableName: 'bill_status_history', updatedAt: false }
  );

  BillStatusHistory.associate = (db) => {
    BillStatusHistory.belongsTo(db.Bill, { foreignKey: 'billId', as: 'bill' });
    BillStatusHistory.belongsTo(db.User, { foreignKey: 'actorId', as: 'actor' });
  };

  return BillStatusHistory;
};
