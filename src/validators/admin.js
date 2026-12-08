const Joi = require('joi');
const { mobile, password, name, idParam } = require('./common');

module.exports = {
  createUser: Joi.object({ name: name.required(), mobile: mobile.required(), tempPassword: password.required() }),
  resetPassword: Joi.object({ tempPassword: password.required() }),
  idParam,
  // TODO: Phase 3 schemas (customers, cards, accounts, workers).
};
