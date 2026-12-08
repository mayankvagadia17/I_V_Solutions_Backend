const multer = require('multer');
const ApiError = require('../utils/ApiError');

const MULTER_CODES = { LIMIT_FILE_SIZE: 'FILE_TOO_LARGE' };

// Every error response has the shape { error: { code, message, details? } }. Stack traces are logged, never returned.
module.exports = function errorHandler(err, req, res, next) {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong';
  let details;

  if (err instanceof ApiError) {
    ({ status, code, message, details } = err);
  } else if (err instanceof multer.MulterError) {
    status = 400;
    code = MULTER_CODES[err.code] || 'UPLOAD_ERROR';
    message = err.message;
  } else if (err.expose && err.status < 500) {
    // body-parser errors: malformed JSON, body too large, etc.
    status = err.status;
    code = err.type === 'entity.too.large' ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST';
    message = err.message;
  }

  if (status >= 500) (req.log || console).error({ err }, 'Unhandled error');
  res.status(status).json({ error: { code, message, ...(details && { details }) } });
};
