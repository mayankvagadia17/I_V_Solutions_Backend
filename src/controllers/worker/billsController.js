const billCycle = require('../../services/billCycle');
const customers = require('../../services/customers');
const wallet = require('../../services/wallet');
const sendCsv = require('../../utils/sendCsv');
const requestContext = require('../../utils/requestContext');

// A worker adds a bill on a customer's behalf; it is auto-assigned like any other bill.
module.exports = {
  customers: async (req, res) => res.json(await customers.listForWorker(req.query)),
  // Read-only: any customer's wallet balance and ledger, and its CSV.
  wallet: async (req, res) => res.json(await wallet.listFor(req.params.id, req.query)),
  exportWallet: async (req, res) => sendCsv(res, await wallet.exportCsv(req.params.id, req.query.period)),
  add: async (req, res) => {
    const { customerId, ...input } = req.body;
    res.status(201).json({ data: await billCycle.addMonthlyBill(customerId, input, requestContext(req)) });
  },
};
