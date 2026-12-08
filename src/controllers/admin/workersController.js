const workers = require('../../services/workers');
const users = require('../../services/users');
const requestContext = require('../../utils/requestContext');
const { ROLES } = require('../../utils/constants');

module.exports = {
  list: async (req, res) => res.json(await workers.list(req.query)),
  update: async (req, res) => res.json({ data: await users.updateUser(ROLES.WORKER, req.params.id, req.body, requestContext(req)) }),
  report: async (req, res) => res.json({ data: await workers.report(req.params.id, req.query) }),
};
