const authService = require('../../services/auth');
const requestContext = require('../../utils/requestContext');

async function signIn(req, res) {
  res.json({ data: await authService.signIn(req.body.mobile, req.body.password) });
}

async function me(req, res) {
  res.json({ data: await authService.getMe(req.user.id) });
}

async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.body;
  res.json({ data: await authService.changePassword(req.user.id, currentPassword, newPassword, requestContext(req)) });
}

async function registerPushToken(req, res) {
  res.json({ data: await authService.registerDeviceToken(req.user.id, req.body.token, req.body.platform) });
}

module.exports = { signIn, me, changePassword, registerPushToken };
