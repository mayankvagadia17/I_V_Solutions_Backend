const tasks = require('../../services/billCycle/tasks');
const proofs = require('../../services/billCycle/proofs');
const requestContext = require('../../utils/requestContext');

// Every call is scoped to the signed-in worker: another worker's task is a 404.
module.exports = {
  list: async (req, res) => res.json(await tasks.list(req.user.id, req.query)),
  get: async (req, res) => res.json({ data: await tasks.get(req.user.id, req.params.id) }),
  history: async (req, res) => res.json(await tasks.history(req.user.id, req.query)),
  submitProof: async (req, res) =>
    res.status(201).json({ data: await proofs.submit(req.user.id, req.params.id, req.body, req.file, requestContext(req)) }),
};
