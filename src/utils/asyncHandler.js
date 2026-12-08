// Express 5 already forwards rejected promises to next(); kept for an explicit, uniform style.
module.exports = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
