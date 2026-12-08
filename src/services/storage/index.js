// Storage service: the only place that knows where files live.
// To move to S3, add an 's3' driver with the same save() signature and switch STORAGE_DRIVER.
const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const { driver, uploadDir } = require('../../config/storage');

const local = {
  async save(buffer, ext) {
    await fs.mkdir(uploadDir, { recursive: true });
    const key = `${randomUUID()}.${ext}`;
    await fs.writeFile(path.join(uploadDir, key), buffer);
    return { key };
  },
};

const drivers = { local };

module.exports = drivers[driver];
