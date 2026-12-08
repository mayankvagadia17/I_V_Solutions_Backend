const billCycle = require('../../services/billCycle');
const reads = require('../../services/billCycle/reads');
const requestContext = require('../../utils/requestContext');

// Every call is scoped to the signed-in customer: another customer's bill is a 404.
module.exports = {
  list: async (req, res) => res.json(await reads.customerList(req.user.id, req.query)),
  get: async (req, res) => res.json({ data: await reads.customerDetail(req.user.id, req.params.id) }),
  add: async (req, res) => res.status(201).json({ data: await billCycle.addMonthlyBill(req.user.id, req.body, requestContext(req)) }),
  approve: async (req, res) => res.json({ data: await billCycle.approve(req.user.id, req.params.id, requestContext(req)) }),
  decline: async (req, res) => res.json({ data: await billCycle.decline(req.user.id, req.params.id, req.body.reason, requestContext(req)) }),
};
