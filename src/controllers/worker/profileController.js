const summary = require('../../services/summary');

module.exports = { profile: async (req, res) => res.json({ data: await summary.workerProfile(req.user.id) }) };
