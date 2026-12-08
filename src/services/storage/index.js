// Storage service: the only place that knows where files live. Files are private: never served
// statically, only through authenticated endpoints that check ownership first.
// To move to S3, add an 's3' driver with the same save/read/remove signatures and switch STORAGE_DRIVER.
const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const { driver, uploadDir } = require('../../config/storage');

const KEY = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;
const CONTENT_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

// Keys are generated here, but they are read back from the database: check them before touching the disk.
function filePath(key) {
  if (!KEY.test(key)) throw new Error(`Invalid storage key: ${key}`);
  return path.join(uploadDir, key);
}

const local = {
  async save(buffer, ext) {
    await fs.mkdir(uploadDir, { recursive: true });
    const key = `${randomUUID()}.${ext}`;
    await fs.writeFile(filePath(key), buffer);
    return { key };
  },
  async read(key) {
    return { buffer: await fs.readFile(filePath(key)), contentType: CONTENT_TYPES[key.split('.').pop()] };
  },
  // Best effort: a file left behind is harmless, a failed request because of cleanup is not.
  async remove(key) {
    if (key) await fs.rm(filePath(key), { force: true });
  },
};

const drivers = { local };

module.exports = drivers[driver];
