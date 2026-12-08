module.exports = (sequelize, DataTypes) => {
  const Notification = sequelize.define(
    'Notification',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      userId: { type: DataTypes.UUID, allowNull: false },
      type: { type: DataTypes.STRING(40), allowNull: false },
      title: { type: DataTypes.STRING(120), allowNull: false },
      body: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      data: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
      readAt: DataTypes.DATE,
    },
    { tableName: 'notifications', updatedAt: false }
  );

  Notification.associate = (db) => {
    Notification.belongsTo(db.User, { foreignKey: 'userId', as: 'user' });
  };

  return Notification;
};
