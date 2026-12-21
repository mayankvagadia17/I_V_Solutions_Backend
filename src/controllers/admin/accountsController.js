const accounts = require('../../services/accounts');
const requestContext = require('../../utils/requestContext');
const sendCsv = require('../../utils/sendCsv');

module.exports = {
  list: async (req, res) => res.json(await accounts.list(req.query)),
  get: async (req, res) => res.json({ data: await accounts.get(req.params.id) }),
  exportTransactions: async (req, res) => {
    const csv = await accounts.exportTransactions(req.params.id, req.query.period);
    sendCsv(res, csv);
  },
  create: async (req, res) => res.status(201).json({ data: await accounts.create(req.body, requestContext(req)) }),
  update: async (req, res) => res.json({ data: await accounts.update(req.params.id, req.body, requestContext(req)) }),
  uploadQr: async (req, res) => res.json({ data: await accounts.setQr(req.params.id, req.file, requestContext(req)) }),
  // Private file: sent only to an authenticated admin, never cached by shared caches.
  qr: async (req, res) => {
    const { buffer, contentType } = await accounts.readQr(req.params.id);
    res.set({ 'Content-Type': contentType, 'Cache-Control': 'private, no-store' }).send(buffer);
  },
};
