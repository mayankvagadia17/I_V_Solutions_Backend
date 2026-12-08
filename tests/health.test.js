const request = require('supertest');
const app = require('../src/app');
const { sequelize } = require('../src/models');

afterEach(() => jest.restoreAllMocks());

describe('GET /api/v1/health', () => {
  it('returns ok when the database is reachable', async () => {
    jest.spyOn(sequelize, 'authenticate').mockResolvedValue();
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up' });
    expect(typeof res.body.uptime).toBe('number');
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('returns 503 when the database is down', async () => {
    jest.spyOn(sequelize, 'authenticate').mockRejectedValue(new Error('ECONNREFUSED'));
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'degraded', db: 'down' });
  });

  it('unknown routes use the standard error shape', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } });
  });
});
