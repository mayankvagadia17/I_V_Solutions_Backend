const usersService = require('../../services/users');
const requestContext = require('../../utils/requestContext');
const { ROLES } = require('../../utils/constants');

const create = (role) => async (req, res) => {
  res.status(201).json({ data: await usersService.createUser({ role, ...req.body }, requestContext(req)) });
};

async function resetPassword(req, res) {
  res.json({ data: await usersService.resetPassword(req.params.id, req.body.tempPassword, requestContext(req)) });
}

module.exports = { createCustomer: create(ROLES.CUSTOMER), createWorker: create(ROLES.WORKER), resetPassword };
