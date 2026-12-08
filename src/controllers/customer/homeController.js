const summary = require('../../services/summary');

module.exports = {
  home: async (req, res) => res.json({ data: await summary.customerHome(req.user.id) }),
  profile: async (req, res) => res.json({ data: await summary.customerProfile(req.user.id) }),
};
