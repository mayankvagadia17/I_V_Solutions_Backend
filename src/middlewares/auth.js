const ApiError = require('../utils/ApiError');
const authService = require('../services/auth');

// Verifies "Authorization: Bearer <jwt>" against the current user row and sets
// req.user = { id, role, name, mustChangePassword }.
module.exports = async function auth(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) throw new ApiError(401, 'UNAUTHORIZED', 'Missing bearer token');

  const user = await authService.authenticate(token);
  req.user = { id: user.id, role: user.role, name: user.name, mustChangePassword: user.mustChangePassword };
  next();
};
