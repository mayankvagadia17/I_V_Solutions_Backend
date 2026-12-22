const billCycle = require('../../services/billCycle');
const customers = require('../../services/customers');
const requestContext = require('../../utils/requestContext');

// A worker adds a bill on a customer's behalf; it is auto-assigned like any other bill.
module.exports = {
  customers: async (req, res) => res.json(await customers.listForWorker(req.query)),
  add: async (req, res) => {
    const { customerId, ...input } = req.body;
    res.status(201).json({ data: await billCycle.addMonthlyBill(customerId, input, requestContext(req)) });
  },
};
