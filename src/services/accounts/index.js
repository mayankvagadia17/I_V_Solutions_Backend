// Business accounts (bank / UPI) with an optional QR image. The balance starts as typed in by the admin,
// then moves with approved money (move): − card bills paid from it, + customer payments into it.
// The admin can still correct it; every manual change needs a reason and is audited with before and after.
const { QueryTypes, UniqueConstraintError } = require('sequelize');
const { sequelize, Account } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { toPaise } = require('../../utils/money');
const { order, pageOptions, listResult } = require('../../utils/list');
const serialize = require('../../utils/serialize');
const storage = require('../storage');
const audit = require('../audit');

const RECENT_TRANSACTIONS = 20;

const upiTaken = (err) => {
  if (err instanceof UniqueConstraintError) throw new ApiError(409, 'UPI_TAKEN', 'This UPI ID is already used by another account');
  throw err;
};

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Account not found');

// Inside an approval's transaction: one atomic UPDATE (the row lock is taken by it), returns the new balance.
async function move(accountId, deltaPaise, transaction) {
  const [row] = await sequelize.query(
    'UPDATE accounts SET balance_paise = balance_paise + :delta, updated_at = now() WHERE id = :accountId RETURNING balance_paise',
    { replacements: { accountId, delta: deltaPaise }, type: QueryTypes.SELECT, transaction }
  );
  return Number(row.balance_paise);
}

async function list(query) {
  const { rows, count } = await Account.findAndCountAll({
    where: query.status ? { status: query.status } : {},
    order: [...order(query.sort), ['id', 'ASC']],
    ...pageOptions(query),
  });
  return listResult(query, rows, count, serialize.account);
}

// Recent money recorded against this account: card bills paid from it (out) and customer payments to it (in).
async function get(accountId) {
  const account = await Account.findByPk(accountId);
  if (!account) throw notFound();

  const rows = await sequelize.query(
    `SELECT * FROM (
       SELECT 'worker_proof' AS type, 'out' AS direction, id, bill_id, amount_paise, reference_id, status, created_at
       FROM worker_proofs WHERE paid_from_account_id = :accountId
       UNION ALL
       SELECT 'customer_payment', 'in', id, bill_id, amount_paise, reference_id, status, created_at
       FROM customer_payments WHERE account_id = :accountId
     ) t
     ORDER BY created_at DESC, id
     LIMIT :limit`,
    { replacements: { accountId, limit: RECENT_TRANSACTIONS }, type: QueryTypes.SELECT }
  );

  return {
    ...serialize.account(account),
    recentTransactions: rows.map((t) => ({
      type: t.type,
      direction: t.direction,
      id: t.id,
      billId: t.bill_id,
      ...serialize.money('amount', t.amount_paise),
      referenceId: t.reference_id,
      status: t.status,
      createdAt: t.created_at,
    })),
  };
}

async function create({ balance = 0, ...fields }, ctx) {
  return sequelize
    .transaction(async (transaction) => {
      const account = await Account.create({ ...fields, balancePaise: toPaise(balance) }, { transaction });
      const after = serialize.account(account);
      await audit.record({ ...ctx, action: 'account.created', entityType: 'account', entityId: account.id, after }, transaction);
      return after;
    })
    .catch(upiTaken);
}

// A balance change is logged as its own action with the admin's reason (validators require it).
async function update(accountId, { balance, reason, ...changes }, ctx) {
  return sequelize
    .transaction(async (transaction) => {
      const account = await Account.findByPk(accountId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!account) throw notFound();

      const before = serialize.account(account);
      await account.update({ ...changes, ...(balance !== undefined && { balancePaise: toPaise(balance) }) }, { transaction });
      const after = serialize.account(account);
      const action = balance !== undefined ? 'account.balance_updated' : 'account.updated';
      await audit.record({ ...ctx, action, entityType: 'account', entityId: account.id, before, after, reason }, transaction);
      return after;
    })
    .catch(upiTaken);
}

// Saves the new image first; if the database change fails, the new file is removed.
// The replaced image is removed only after the change has committed.
async function setQr(accountId, file, ctx) {
  const { key } = await storage.save(file.buffer, file.ext);
  let oldKey;
  try {
    const after = await sequelize.transaction(async (transaction) => {
      const account = await Account.findByPk(accountId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!account) throw notFound();

      oldKey = account.qrKey;
      await account.update({ qrKey: key }, { transaction });
      await audit.record(
        { ...ctx, action: 'account.qr_uploaded', entityType: 'account', entityId: account.id, before: { hasQr: Boolean(oldKey) }, after: { hasQr: true } },
        transaction
      );
      return serialize.account(account);
    });
    await storage.remove(oldKey).catch(() => {});
    return after;
  } catch (err) {
    await storage.remove(key).catch(() => {});
    throw err;
  }
}

async function readQr(accountId) {
  const account = await Account.findByPk(accountId, { attributes: ['id', 'qrKey'] });
  if (!account?.qrKey) throw new ApiError(404, 'NOT_FOUND', 'This account has no QR image');
  return storage.read(account.qrKey);
}

// Worker: where they can say a card bill was paid from. Active only; no balance, no QR.
async function listForWorker() {
  const rows = await Account.findAll({ where: { status: 'active' }, order: [['name', 'ASC'], ['id', 'ASC']] });
  return rows.map((a) => ({ id: a.id, name: a.name, bankName: a.bankName ?? null, accountLast4: a.accountLast4 ?? null, upiId: a.upiId ?? null }));
}

module.exports = { list, get, create, update, setQr, readQr, listForWorker, move };
