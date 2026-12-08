module.exports = (sequelize, DataTypes) => {
  const IdempotencyKey = sequelize.define(
    'IdempotencyKey',
    {
      userId: { type: DataTypes.UUID, primaryKey: true },
      key: { type: DataTypes.STRING(100), primaryKey: true },
      method: { type: DataTypes.STRING(10), allowNull: false },
      path: { type: DataTypes.STRING(300), allowNull: false },
      requestHash: { type: DataTypes.CHAR(64), allowNull: false },
      statusCode: DataTypes.INTEGER, // null while the first request is still running
      responseBody: DataTypes.JSONB,
      expiresAt: { type: DataTypes.DATE, allowNull: false },
    },
    { tableName: 'idempotency_keys', updatedAt: false }
  );

  IdempotencyKey.associate = (db) => {
    IdempotencyKey.belongsTo(db.User, { foreignKey: 'userId', as: 'user' });
  };

  return IdempotencyKey;
};
