// Storage service: the only place that knows where files live. Files are private: never served
// statically, only through authenticated endpoints that check ownership first.
// STORAGE_DRIVER: 'local' (disk, Docker) or 's3' (Neon Object Storage, private bucket; AWS_* env vars from neon env pull).
const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const { driver, uploadDir, bucket } = require('../../config/storage');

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

// Credentials, endpoint and region come from the standard AWS_* env vars. Loaded only when used.
function s3Driver() {
  const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
  const s3 = new S3Client({ forcePathStyle: true }); // Neon needs path-style addressing
  const keyOk = (key) => {
    if (!KEY.test(key)) throw new Error(`Invalid storage key: ${key}`);
    return key;
  };
  return {
    async save(buffer, ext) {
      const key = `${randomUUID()}.${ext}`;
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: CONTENT_TYPES[ext] }));
      return { key };
    },
    async read(key) {
      const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: keyOk(key) }));
      return { buffer: Buffer.from(await res.Body.transformToByteArray()), contentType: CONTENT_TYPES[key.split('.').pop()] };
    },
    async remove(key) {
      if (key) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: keyOk(key) }));
    },
  };
}

module.exports = driver === 's3' ? s3Driver() : local;
