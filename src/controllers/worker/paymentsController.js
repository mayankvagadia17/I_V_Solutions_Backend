const payments = require('../../services/billCycle/payments');
const requestContext = require('../../utils/requestContext');

// Workers review customer repayments exactly like the admin; the screenshot comes from the worker route.
const forWorker = (p) => ({ ...p, screenshotUrl: p.screenshotUrl.replace('/api/v1/admin/', '/api/v1/worker/') });
const reviewed = ({ payment, bill }) => ({ payment: forWorker(payment), bill });

module.exports = {
  list: async (req, res) => {
    const page = await payments.list(req.query);
    res.json({ ...page, data: page.data.map(forWorker) });
  },
  approve: async (req, res) => res.json({ data: reviewed(await payments.approve(req.params.id, requestContext(req))) }),
  reject: async (req, res) => res.json({ data: reviewed(await payments.reject(req.params.id, req.body.reason, requestContext(req))) }),
  // Private file: sent only to signed-in staff, never cached by shared caches.
  screenshot: async (req, res) => {
    const { buffer, contentType } = await payments.readScreenshot(req.params.id);
    res.set({ 'Content-Type': contentType, 'Cache-Control': 'private, no-store' }).send(buffer);
  },
};
