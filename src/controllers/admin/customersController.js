const customers = require('../../services/customers');
const users = require('../../services/users');
const wallet = require('../../services/wallet');
const sendCsv = require('../../utils/sendCsv');
const requestContext = require('../../utils/requestContext');
const { ROLES } = require('../../utils/constants');

module.exports = {
  list: async (req, res) => res.json(await customers.list(req.query)),
  get: async (req, res) => res.json({ data: await customers.get(req.params.id) }),
  wallet: async (req, res) => res.json(await wallet.listFor(req.params.id, req.query)),
  exportWallet: async (req, res) => sendCsv(res, await wallet.exportCsv(req.params.id, req.query.period)),
  update: async (req, res) => res.json({ data: await users.updateUser(ROLES.CUSTOMER, req.params.id, req.body, requestContext(req)) }),
  addCard: async (req, res) => res.status(201).json({ data: await customers.addCard(req.params.id, req.body, requestContext(req)) }),
  updateCard: async (req, res) => res.json({ data: await customers.updateCard(req.params.id, req.body, requestContext(req)) }),
};
