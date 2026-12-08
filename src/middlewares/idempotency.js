const { createHash } = require('crypto');
const ApiError = require('../utils/ApiError');
const idempotencyService = require('../services/idempotency');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

// Mount after auth. Every write accepts "Idempotency-Key: <uuid>"; idempotency({ required: true }) demands it.
// The 2xx response is stored before it is sent, so a repeat always finds it and gets the same answer.
// Handlers on idempotent routes must respond with res.json().
// Uploads: at router level a multipart body is not parsed yet, so this skips it. Upload routes mount
// idempotency() again after uploadImage(), and the file's content is then part of the request hash.
module.exports = ({ required = false } = {}) =>
  async function idempotency(req, res, next) {
    if (READ_ONLY.has(req.method)) return next();
    if (req.is('multipart/form-data') && !req.file) return next();
    if (req.idempotencyKey) return next(); // already claimed earlier in the chain

    const header = req.get('Idempotency-Key');
    if (!header) {
      if (required) throw new ApiError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required');
      return next();
    }
    if (!UUID.test(header)) throw new ApiError(400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key must be a UUID');

    const scope = { userId: req.user.id, key: header.toLowerCase() };
    const fileHash = req.file?.buffer ? createHash('sha256').update(req.file.buffer).digest('hex') : null;
    const requestHash = createHash('sha256')
      .update(JSON.stringify([req.originalUrl, req.body ?? null, fileHash]))
      .digest('hex');
    const claim = await idempotencyService.begin({ ...scope, method: req.method, path: req.baseUrl + req.path, requestHash });

    if (claim.state === 'replay') {
      return res.status(claim.statusCode).set('Idempotent-Replayed', 'true').json(claim.body);
    }

    const send = res.json.bind(res);
    res.json = (body) => {
      const ok = res.statusCode >= 200 && res.statusCode < 300;
      const store = ok
        ? idempotencyService.complete({ ...scope, statusCode: res.statusCode, body })
        : idempotencyService.release(scope);
      store
        .catch((err) => req.log?.error({ err }, 'Idempotency store failed'))
        .finally(() => send(body));
      return res;
    };
    req.idempotencyKey = scope.key;
    next();
  };
