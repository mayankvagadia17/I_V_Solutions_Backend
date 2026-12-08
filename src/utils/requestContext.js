// The only bridge from an HTTP request to a service: who is acting, and the request id for the audit log.
const requestContext = (req) => ({
  actor: { type: req.user.role, id: req.user.id },
  requestId: req.id ? String(req.id) : null,
});

module.exports = requestContext;
