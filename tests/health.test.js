const request = require('supertest');
const app = require('../src/app');
const { sequelize } = require('../src/models');

afterEach(() => jest.restoreAllMocks());

describe('GET /api/v1/health (liveness)', () => {
  it('returns ok without touching the database', async () => {
    const query = jest.spyOn(sequelize, 'query').mockRejectedValue(new Error('ECONNREFUSED'));
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', uptime: expect.any(Number) });
    expect(res.headers['x-request-id']).toBeDefined();
    expect(query).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/ready (readiness)', () => {
  it('is ready when the database answers', async () => {
    const res = await request(app).get('/api/v1/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready', db: 'up' });
  });

  it('returns 503 when the database is down', async () => {
    jest.spyOn(sequelize, 'query').mockRejectedValue(new Error('ECONNREFUSED'));
    const res = await request(app).get('/api/v1/ready');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'not_ready', db: 'down' });
  });
});

it('app database connections carry the query and idle-transaction time limits', async () => {
  const [[row]] = await sequelize.query('SELECT current_setting(\'statement_timeout\') AS st, current_setting(\'idle_in_transaction_session_timeout\') AS idle');
  expect(row).toEqual({ st: '15s', idle: '30s' });
});

it('unknown routes use the standard error shape', async () => {
  const res = await request(app).get('/api/v1/nope');
  expect(res.status).toBe(404);
  expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } });
});
