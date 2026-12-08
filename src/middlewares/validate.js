const ApiError = require('../utils/ApiError');

// validate(schema) checks req.body; validate(schema, 'query' | 'params') for others.
// Unknown fields are rejected. The source is replaced with the validated (coerced) value.
module.exports = (schema, source = 'body') => (req, res, next) => {
  const { value, error } = schema.validate(req[source] ?? {}, { abortEarly: false });
  if (error) {
    const details = error.details.map((d) => ({ field: d.path.join('.'), message: d.message }));
    return next(new ApiError(400, 'VALIDATION_ERROR', 'Invalid request', details));
  }
  // req.query is a getter in Express 5, so define rather than assign.
  Object.defineProperty(req, source, { value, writable: true, configurable: true, enumerable: true });
  next();
};
