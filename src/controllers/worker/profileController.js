const summary = require('../../services/summary');
const accounts = require('../../services/accounts');

module.exports = {
  profile: async (req, res) => res.json({ data: await summary.workerProfile(req.user.id) }),
  accounts: async (req, res) => res.json({ data: await accounts.listForWorker() }),
};
