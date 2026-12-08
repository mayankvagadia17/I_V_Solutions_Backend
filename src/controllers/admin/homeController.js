const summary = require('../../services/summary');
const audit = require('../../services/audit');

module.exports = {
  home: async (req, res) => res.json({ data: await summary.adminHome() }),
  auditLog: async (req, res) => res.json(await audit.list(req.query)),
};
