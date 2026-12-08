const { ROLES, ACCOUNT_STATUS } = require('../utils/constants');

module.exports = (sequelize, DataTypes) => {
  const User = sequelize.define(
    'User',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      role: { type: DataTypes.STRING(10), allowNull: false, validate: { isIn: [Object.values(ROLES)] } },
      name: { type: DataTypes.STRING(100), allowNull: false },
      mobile: { type: DataTypes.CHAR(10), allowNull: false },
      passwordHash: { type: DataTypes.STRING(100), allowNull: false },
      status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: ACCOUNT_STATUS.ACTIVE },
      mustChangePassword: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      tokenVersion: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      failedLoginCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      lockedUntil: DataTypes.DATE,
      lastLoginAt: DataTypes.DATE,
      lastAssignedAt: DataTypes.DATE,
    },
    {
      tableName: 'users',
      // The hash never leaves the model unless a query asks for it: User.scope('withPassword').
      defaultScope: { attributes: { exclude: ['passwordHash'] } },
      scopes: { withPassword: { attributes: { include: ['passwordHash'] } } },
    }
  );

  User.associate = (db) => {
    User.hasOne(db.Customer, { foreignKey: 'userId', as: 'customer' });
    User.hasMany(db.Bill, { foreignKey: 'workerId', as: 'assignedBills' });
    User.hasMany(db.WorkerProof, { foreignKey: 'workerId', as: 'proofs' });
    User.hasMany(db.Notification, { foreignKey: 'userId', as: 'notifications' });
    User.hasMany(db.DeviceToken, { foreignKey: 'userId', as: 'deviceTokens' });
  };

  return User;
};
