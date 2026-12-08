const { QueryTypes } = require('sequelize');
const { sequelize, IdempotencyKey } = require('../../models');
const ApiError = require('../../utils/ApiError');

const TTL_HOURS = 24;
const ABANDONED_SECONDS = 60; // a claim never completed (crash, lost response) can be retried after this

// Claims a key for this user. Returns { state: 'new' } or { state: 'replay', statusCode, body }.
async function begin({ userId, key, method, path, requestHash }) {
  // An expired or abandoned claim no longer blocks the key.
  await sequelize.query(
    `DELETE FROM idempotency_keys
     WHERE user_id = :userId AND key = :key
       AND (expires_at < now() OR (status_code IS NULL AND created_at < now() - make_interval(secs => :abandoned)))`,
    { replacements: { userId, key, abandoned: ABANDONED_SECONDS } }
  );

  const claimed = await sequelize.query(
    `INSERT INTO idempotency_keys (user_id, key, method, path, request_hash, expires_at)
     VALUES (:userId, :key, :method, :path, :requestHash, now() + make_interval(hours => :ttl))
     ON CONFLICT (user_id, key) DO NOTHING
     RETURNING key`,
    { replacements: { userId, key, method, path, requestHash, ttl: TTL_HOURS }, type: QueryTypes.SELECT }
  );
  if (claimed.length) return { state: 'new' };

  const row = await IdempotencyKey.findOne({ where: { userId, key } });
  if (!row || row.statusCode === null) {
    throw new ApiError(409, 'REQUEST_IN_PROGRESS', 'This request is still being processed, try again shortly');
  }
  if (row.requestHash !== requestHash || row.method !== method || row.path !== path) {
    throw new ApiError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different request');
  }
  return { state: 'replay', statusCode: row.statusCode, body: row.responseBody };
}

const complete = ({ userId, key, statusCode, body }) =>
  IdempotencyKey.update({ statusCode, responseBody: body ?? null }, { where: { userId, key } });

// A failed request frees its key so the client can correct the request and retry.
const release = ({ userId, key }) => IdempotencyKey.destroy({ where: { userId, key, statusCode: null } });

module.exports = { begin, complete, release, TTL_HOURS, ABANDONED_SECONDS };
