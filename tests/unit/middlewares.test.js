const fs = require('fs');
const express = require('express');
const request = require('supertest');
const Joi = require('joi');
const requireRole = require('../../src/middlewares/requireRole');
const validate = require('../../src/middlewares/validate');
const notFound = require('../../src/middlewares/notFound');
const errorHandler = require('../../src/middlewares/errorHandler');
const { uploadImage } = require('../../src/middlewares/upload');
const ApiError = require('../../src/utils/ApiError');
const { uploadDir } = require('../../src/config/storage');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPG = Buffer.from('ffd8ffe000104a464946', 'hex');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);

function appWith(...handlers) {
  const app = express();
  app.use(express.json({ limit: '1kb' }));
  app.all('/t', ...handlers, (req, res) => res.json({ user: req.user, body: req.body, query: req.query, file: req.file }));
  app.get('/boom', () => {
    throw new Error('secret internals');
  });
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

describe('requireRole', () => {
  const as = (role) => (req, res, next) => {
    req.user = role && { id: 'u1', role };
    next();
  };

  it('lets the right role through and blocks others', async () => {
    expect((await request(appWith(as('admin'), requireRole('admin'))).get('/t')).status).toBe(200);
    const res = await request(appWith(as('worker'), requireRole('admin'))).get('/t');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect((await request(appWith(as(null), requireRole('admin'))).get('/t')).status).toBe(403);
  });
});

describe('validate', () => {
  const schema = Joi.object({ amount: Joi.number().positive().required(), page: Joi.number().integer() });

  it('replaces the body with the validated, coerced value', async () => {
    const res = await request(appWith(validate(schema))).post('/t').send({ amount: '45230' });
    expect(res.status).toBe(200);
    expect(res.body.body).toEqual({ amount: 45230 });
  });

  it('rejects unknown fields with per-field details', async () => {
    const res = await request(appWith(validate(schema))).post('/t').send({ amount: 1, extra: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({
      code: 'VALIDATION_ERROR',
      message: 'Invalid request',
      details: [{ field: 'extra', message: '"extra" is not allowed' }],
    });
  });

  it('validates the query too (a getter in Express 5)', async () => {
    const res = await request(appWith(validate(schema, 'query'))).get('/t?amount=10&page=2');
    expect(res.body.query).toEqual({ amount: 10, page: 2 });
  });

  it('returns VALIDATION_ERROR on bad input', async () => {
    const res = await request(appWith(validate(schema))).post('/t').send({ amount: -1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('uploadImage', () => {
  const app = appWith(...uploadImage('screenshot'), (req, res) => res.json({ ext: req.file.ext, size: req.file.size, bytes: req.file.buffer.length }));
  const filesOnDisk = () => (fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir).filter((f) => f !== '.gitkeep') : []);

  it.each([
    ['png', PNG, 'image/png'],
    ['jpg', JPG, 'image/jpeg'],
    ['webp', WEBP, 'image/webp'],
  ])('accepts a real %s and keeps it in memory for the service to save', async (ext, buf, contentType) => {
    const before = filesOnDisk().length;
    const res = await request(app).post('/t').attach('screenshot', buf, { filename: 'whatever.bin', contentType });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ext, size: buf.length, bytes: buf.length }); // type from content, not the file name
    expect(filesOnDisk()).toHaveLength(before);
  });

  it('rejects a file whose content is not an image even if it claims to be', async () => {
    const res = await request(app).post('/t').attach('screenshot', Buffer.from('not an image'), { filename: 'x.png', contentType: 'image/png' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
  });

  it('rejects a disallowed mime type, a missing file and a file over 5 MB', async () => {
    const pdf = await request(app).post('/t').attach('screenshot', Buffer.from('%PDF'), { filename: 'x.pdf', contentType: 'application/pdf' });
    expect(pdf.body.error.code).toBe('INVALID_FILE_TYPE');

    const none = await request(app).post('/t').field('note', 'x');
    expect(none.body.error.code).toBe('FILE_REQUIRED');

    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    const tooBig = await request(app).post('/t').attach('screenshot', big, { filename: 'x.png', contentType: 'image/png' });
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.error.code).toBe('FILE_TOO_LARGE');
  });
});

describe('errorHandler', () => {
  const app = appWith();

  it('hides internal errors behind INTERNAL_ERROR with no stack', async () => {
    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
  });

  it('maps malformed and oversized JSON to 400 / 413', async () => {
    const bad = await request(app).post('/t').set('Content-Type', 'application/json').send('{bad');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('BAD_REQUEST');
    const big = await request(app).post('/t').send({ x: 'a'.repeat(2000) });
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('passes ApiError through unchanged', async () => {
    const custom = express();
    custom.get('/x', () => {
      throw new ApiError(409, 'INVALID_STATE', 'Bill is not waiting for approval');
    });
    custom.use(errorHandler);
    const res = await request(custom).get('/x');
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({ code: 'INVALID_STATE', message: 'Bill is not waiting for approval' });
  });
});
