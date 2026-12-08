module.exports = (sequelize, DataTypes) => {
  const DeviceToken = sequelize.define(
    'DeviceToken',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      userId: { type: DataTypes.UUID, allowNull: false },
      token: { type: DataTypes.TEXT, allowNull: false },
      platform: { type: DataTypes.STRING(10), allowNull: false },
      lastSeenAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    { tableName: 'device_tokens' }
  );

  DeviceToken.associate = (db) => {
    DeviceToken.belongsTo(db.User, { foreignKey: 'userId', as: 'user' });
  };

  return DeviceToken;
};
