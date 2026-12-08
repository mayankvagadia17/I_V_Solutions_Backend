const notification = require('../services/notification');

// Shared by every role: always the signed-in user's own alerts.
module.exports = {
  list: async (req, res) => res.json(await notification.list(req.user.id, req.query)),
  read: async (req, res) => res.json({ data: await notification.markRead(req.user.id, req.params.id) }),
  readAll: async (req, res) => res.json({ data: await notification.markAllRead(req.user.id) }),
};
