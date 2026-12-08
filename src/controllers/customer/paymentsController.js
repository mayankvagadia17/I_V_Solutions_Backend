const payments = require('../../services/billCycle/payments');
const wallet = require('../../services/wallet');
const requestContext = require('../../utils/requestContext');

// Scoped to the signed-in customer: another customer's bill is a 404.
module.exports = {
  screen: async (req, res) => res.json({ data: await payments.payScreen(req.user.id, req.params.id) }),
  submit: async (req, res) =>
    res.status(201).json({ data: await payments.submit(req.user.id, req.params.id, req.body, req.file, requestContext(req)) }),
  accountQr: async (req, res) => {
    const { buffer, contentType } = await payments.readAccountQr(req.params.id);
    res.set({ 'Content-Type': contentType, 'Cache-Control': 'private, no-store' }).send(buffer);
  },
  wallet: async (req, res) => res.json(await wallet.list(req.user.id, req.query)),
};
