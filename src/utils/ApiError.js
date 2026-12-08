// details (optional): extra machine-readable info, e.g. [{ field, message }] for validation errors.
class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

module.exports = ApiError;
