const request = require('supertest');
const { createApp } = require('../../src/app');
const { resetDb } = require('../helpers/db');
const { api } = require('../helpers/api');

beforeAll(resetDb);

describe('rate limits', () => {
  it('is strict on sign-in and returns the standard error shape', async () => {
    const app = createApp({ signInLimit: 2 });
    const body = { mobile: '9000000000', password: 'whatever1' };
    await request(app).post('/api/v1/auth/sign-in').send(body);
    await request(app).post('/api/v1/auth/sign-in').send(body);
    const res = await request(app).post('/api/v1/auth/sign-in').send(body);
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests, try again later' } });
  });

  it('limits the rest of the API separately', async () => {
    const app = createApp({ apiLimit: 1 });
    await request(app).get('/api/v1/auth/me');
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(429);
  });

  it('never limits the health and readiness probes', async () => {
    const app = createApp({ apiLimit: 1 });
    for (let i = 0; i < 3; i++) {
      expect((await request(app).get('/api/v1/health')).status).toBe(200);
      expect((await request(app).get('/api/v1/ready')).status).toBe(200);
    }
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401); // the probes used none of the 1 allowed
  });
});

describe('CORS, headers and request ids', () => {
  it('allows listed browser origins and requests with no Origin (mobile apps)', async () => {
    const allowed = await api().get('/api/v1/health').set('Origin', 'https://admin.ivsolutions.test');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://admin.ivsolutions.test');

    const other = await api().get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();

    expect((await api().get('/api/v1/health')).status).toBe(200);
  });

  it('sets security headers and does not reveal Express', async () => {
    const res = await api().get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('keeps a safe incoming X-Request-Id and replaces an unsafe one', async () => {
    expect((await api().get('/api/v1/health').set('X-Request-Id', 'abc-123')).headers['x-request-id']).toBe('abc-123');
    const bad = await api().get('/api/v1/health').set('X-Request-Id', 'x'.repeat(65));
    expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});
