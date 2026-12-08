const proofs = require('../../services/billCycle/proofs');
const requestContext = require('../../utils/requestContext');

module.exports = {
  list: async (req, res) => res.json(await proofs.list(req.query)),
  approve: async (req, res) => res.json({ data: await proofs.approve(req.params.id, requestContext(req)) }),
  reject: async (req, res) => res.json({ data: await proofs.reject(req.params.id, req.body.reason, requestContext(req)) }),
  // Private file: sent only to an authenticated admin, never cached by shared caches.
  screenshot: async (req, res) => {
    const { buffer, contentType } = await proofs.readScreenshot(req.params.id);
    res.set({ 'Content-Type': contentType, 'Cache-Control': 'private, no-store' }).send(buffer);
  },
};
