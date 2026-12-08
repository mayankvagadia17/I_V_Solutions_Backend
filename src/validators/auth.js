const Joi = require('joi');
const { mobile, password } = require('./common');

module.exports = {
  // Sign-in only checks shape; the password policy applies when passwords are set, not when typed.
  signIn: Joi.object({ mobile: mobile.required(), password: Joi.string().min(1).max(72).required() }),
  changePassword: Joi.object({
    currentPassword: Joi.string().min(1).max(72).required(),
    newPassword: password.required(),
  }),
  pushToken: Joi.object({
    token: Joi.string().trim().min(1).max(4096).required(),
    platform: Joi.string().valid('android', 'ios').required(),
  }),
};
