const summary = require('../../services/summary');
const accounts = require('../../services/accounts');
const sendCsv = require('../../utils/sendCsv');

module.exports = {
  profile: async (req, res) => res.json({ data: await summary.workerProfile(req.user.id) }),
  exportHistory: async (req, res) => sendCsv(res, await accounts.exportWorkerProofs(req.user.id, req.query.period)),
  accounts: async (req, res) => res.json({ data: await accounts.listForWorker() }),
  // Read-only: same ledger as the admin's, without the QR link (that endpoint is admin only).
  account: async (req, res) => res.json({ data: { ...(await accounts.get(req.params.id)), qrUrl: null } }),
  exportTransactions: async (req, res) => sendCsv(res, await accounts.exportTransactions(req.params.id, req.query.period)),
};
