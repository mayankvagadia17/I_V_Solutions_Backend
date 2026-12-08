// Append-only (DB trigger). Written inside the same transaction as the change it records.
module.exports = (sequelize, DataTypes) => {
  const AuditLog = sequelize.define(
    'AuditLog',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      actorType: { type: DataTypes.STRING(10), allowNull: false },
      actorId: DataTypes.UUID,
      action: { type: DataTypes.STRING(60), allowNull: false },
      entityType: { type: DataTypes.STRING(40), allowNull: false },
      entityId: { type: DataTypes.UUID, allowNull: false },
      before: DataTypes.JSONB,
      after: DataTypes.JSONB,
      reason: DataTypes.TEXT,
      requestId: DataTypes.STRING(64),
    },
    { tableName: 'audit_logs', updatedAt: false }
  );

  AuditLog.associate = (db) => {
    AuditLog.belongsTo(db.User, { foreignKey: 'actorId', as: 'actor' });
  };

  return AuditLog;
};
