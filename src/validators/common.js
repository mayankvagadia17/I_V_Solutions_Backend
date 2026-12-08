const Joi = require('joi');

const mobile = Joi.string()
  .pattern(/^[6-9][0-9]{9}$/)
  .messages({ 'string.pattern.base': '"{#label}" must be a 10-digit Indian mobile number' });

// 8–72 characters (bcrypt uses at most 72 bytes), at least one letter and one digit.
const password = Joi.string()
  .min(8)
  .max(72)
  .pattern(/[A-Za-z]/, 'letter')
  .pattern(/[0-9]/, 'digit')
  .messages({ 'string.pattern.name': '"{#label}" must contain at least one {#name}' });

const name = Joi.string().trim().min(2).max(100);
const uuid = Joi.string().guid({ version: ['uuidv4', 'uuidv5', 'uuidv7'] });
const idParam = Joi.object({ id: uuid.required() });

module.exports = { mobile, password, name, uuid, idParam };
