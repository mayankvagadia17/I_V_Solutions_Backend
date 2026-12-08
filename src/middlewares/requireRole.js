const ApiError = require('../utils/ApiError');

// Use after auth: router.use(auth, requireRole(ROLES.ADMIN))
module.exports = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role) ? next() : next(new ApiError(403, 'FORBIDDEN', 'Not allowed for this role'));
