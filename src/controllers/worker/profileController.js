const summary = require('../../services/summary');
const accounts = require('../../services/accounts');
const sendCsv = require('../../utils/sendCsv');

module.exports = {
  profile: async (req, res) => res.json({ data: await summary.workerProfile(req.user.id) }),
  exportHistory: async (req, res) => sendCsv(res, await accounts.exportWorkerProofs(req.user.id, req.query.period)),
  accounts: async (req, res) => res.json({ data: await accounts.listForWorker() }),
};
