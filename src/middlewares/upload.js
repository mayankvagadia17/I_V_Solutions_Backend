const multer = require('multer');
const ApiError = require('../utils/ApiError');
const { maxFileSize } = require('../config/storage');

const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

// The mimetype is client-supplied, so the real type is checked from the file's first bytes.
function sniffExt(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

const parser = multer({
  storage: multer.memoryStorage(), // buffer in memory, then hand to the storage service
  limits: { fileSize: maxFileSize, files: 1 },
  fileFilter: (req, file, cb) =>
    ALLOWED_MIME.includes(file.mimetype)
      ? cb(null, true)
      : cb(new ApiError(400, 'INVALID_FILE_TYPE', 'Only JPG, PNG or WEBP images are allowed')),
});

// Usage: router.post('/x', ...uploadImage('screenshot'), idempotency(), controller)
// Checks the file only; it is not saved here. After it runs, req.file = { buffer, ext, size }.
// The service saves it through services/storage, so a rejected or replayed request leaves no file behind.
function uploadImage(field) {
  return [
    parser.single(field),
    (req, res, next) => {
      if (!req.file) return next(new ApiError(400, 'FILE_REQUIRED', `"${field}" image is required`));
      const ext = sniffExt(req.file.buffer);
      if (!ext) return next(new ApiError(400, 'INVALID_FILE_TYPE', 'File is not a valid JPG, PNG or WEBP image'));
      req.file = { buffer: req.file.buffer, ext, size: req.file.size };
      next();
    },
  ];
}

module.exports = { uploadImage, sniffExt };
