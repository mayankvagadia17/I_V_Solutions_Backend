// Helpers for HTTP tests: real users with a known password, tokens, idempotency keys.
const bcrypt = require('bcrypt');
const request = require('supertest');
const { randomUUID } = require('crypto');
const app = require('../../src/app');
const { db } = require('./db');
const { issueToken } = require('../../src/services/auth');

const PASSWORD = 'Ivsol2026pass';
const HASH = bcrypt.hashSync(PASSWORD, 4);
let n = 0;

async function makeUser(role, over = {}) {
  n += 1;
  const user = await db.User.create({
    role,
    name: `Test ${role} ${n}`,
    mobile: `8${String(100000000 + n).slice(-9)}`,
    passwordHash: HASH,
    mustChangePassword: false,
    ...over,
  });
  if (role === 'customer') await db.Customer.create({ userId: user.id });
  return user;
}

const bearer = (user) => ({ Authorization: `Bearer ${issueToken(user)}` });
const api = () => request(app);
const newKey = () => randomUUID();
const auditRows = (where) => db.AuditLog.findAll({ where, order: [['createdAt', 'ASC']] });

module.exports = { PASSWORD, makeUser, bearer, api, newKey, auditRows };
