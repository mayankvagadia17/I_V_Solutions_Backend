const ApiError = require('../utils/ApiError');

// Users with a temporary password may only use the /auth routes until they change it.
module.exports = (req, res, next) =>
  req.user?.mustChangePassword
    ? next(new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', 'Change your temporary password to continue'))
    : next();
