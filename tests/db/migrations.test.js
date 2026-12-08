const { QueryTypes } = require('sequelize');
const { db, APP_TABLES, resetDb, sequelizeCli } = require('../helpers/db');

const select = (sql) => db.sequelize.query(sql, { type: QueryTypes.SELECT });

const tables = async () => {
  const rows = await select(
    `SELECT table_name::text AS name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name <> 'SequelizeMeta' ORDER BY table_name`
  );
  return rows.map((r) => r.name);
};

describe('migrations', () => {
  beforeAll(resetDb);

  it('undo all, then re-apply, leaving every table in place', async () => {
    sequelizeCli('db:migrate:undo:all');
    expect(await tables()).toEqual([]);
    const fns = await select(`SELECT 1 FROM pg_proc WHERE proname = 'forbid_row_change'`);
    expect(fns).toHaveLength(0);

    sequelizeCli('db:migrate');
    expect(await tables()).toEqual([...APP_TABLES].sort());
  });
});

describe('seeders', () => {
  afterAll(resetDb);

  it('seed and unseed the demo data', async () => {
    sequelizeCli('db:seed:all');
    const counts = await select(`
      SELECT (SELECT count(*) FROM users WHERE role = 'admin') AS admins,
             (SELECT count(*) FROM users WHERE role = 'worker') AS workers,
             (SELECT count(*) FROM customers) AS customers,
             (SELECT count(*) FROM cards) AS cards,
             (SELECT count(*) FROM accounts) AS accounts`);
    expect(counts[0]).toEqual({ admins: 1, workers: 2, customers: 2, cards: 2, accounts: 2 });

    sequelizeCli('db:seed:undo:all');
    const [left] = await select('SELECT count(*) AS n FROM users');
    expect(left.n).toBe(0);
  });

  it('refuses to seed in production', () => {
    const prev = { NODE_ENV: process.env.NODE_ENV, BCRYPT_COST: process.env.BCRYPT_COST };
    Object.assign(process.env, { NODE_ENV: 'production', BCRYPT_COST: '12' }); // a valid production config
    try {
      expect(() => sequelizeCli('db:seed:all')).toThrow(/Refusing to seed demo data in production/);
    } finally {
      Object.assign(process.env, prev);
    }
  });
});
