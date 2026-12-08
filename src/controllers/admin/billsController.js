const billCycle = require('../../services/billCycle');
const requestContext = require('../../utils/requestContext');

module.exports = {
  create: async (req, res) => res.status(201).json({ data: await billCycle.createFirstBill(req.params.id, req.body, requestContext(req)) }),
  edit: async (req, res) => res.json({ data: await billCycle.edit(req.params.id, req.body, requestContext(req)) }),
  changeWorker: async (req, res) => res.json({ data: await billCycle.changeWorker(req.params.id, req.body.workerId, requestContext(req)) }),
};
