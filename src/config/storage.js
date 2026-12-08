const path = require('path');
const env = require('./env');

module.exports = Object.freeze({
  driver: env.STORAGE_DRIVER,
  uploadDir: path.resolve(__dirname, '../..', env.UPLOAD_DIR),
  maxFileSize: 5 * 1024 * 1024,
});
