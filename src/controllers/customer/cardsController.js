const customers = require('../../services/customers');
const requestContext = require('../../utils/requestContext');

module.exports = {
  add: async (req, res) => res.status(201).json({ data: await customers.addOwnCard(req.user.id, req.body, requestContext(req)) }),
  deactivate: async (req, res) => res.json({ data: await customers.deactivateOwnCard(req.user.id, req.params.id, requestContext(req)) }),
};
