// Business accounts (bank / UPI) with an optional QR image. The balance starts as typed in by the admin,
// then moves with approved money (move): − card bills paid from it, + customer payments into it.
// The admin can still correct it; every manual change needs a reason and is audited with before and after.
const { QueryTypes, UniqueConstraintError } = require('sequelize');
const { sequelize, Account } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { toPaise, toRupees } = require('../../utils/money');
const { indiaDate, indiaDayStart, addDays } = require('../../utils/time');
const { BUSINESS_TZ } = require('../../utils/constants');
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

// The India-time moment a period starts: today, this week (from Monday), this month; null for all.
function periodStart(period, today = indiaDate()) {
  if (period === 'today') return indiaDayStart(today);
  if (period === 'week') return indiaDayStart(addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)));
  if (period === 'month') return indiaDayStart(`${today.slice(0, 7)}-01`);
  return null;
}

const indiaDateTime = new Intl.DateTimeFormat('sv-SE', { timeZone: BUSINESS_TZ, dateStyle: 'short', timeStyle: 'short' }); // "2026-12-18 19:54"

// One CSV cell. Text that a spreadsheet would run as a formula (= + - @) is prefixed with ' so it stays text.
const csvCell = (value) => {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`; // a plain number (−balance) stays a number
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

// Every transaction of the account in the period as a CSV file (opens in Excel), oldest first.
// ponytail: built in memory; stream it if an account ever has hundreds of thousands of rows.
async function exportTransactions(accountId, period) {
  const account = await Account.findByPk(accountId, { attributes: ['id'] });
  if (!account) throw notFound();

  const rows = await sequelize.query(
    `SELECT t.*, u.name AS customer_name, c.name AS card_name, c.last4 AS card_last4, w.name AS worker_name, w.mobile AS worker_mobile
     FROM (
       SELECT 'out' AS direction, id, bill_id, worker_id, amount_paise, reference_id, status, created_at
       FROM worker_proofs WHERE paid_from_account_id = :accountId
       UNION ALL
       SELECT 'in', id, bill_id, NULL, amount_paise, reference_id, status, created_at
       FROM customer_payments WHERE account_id = :accountId
     ) t
     JOIN bills b ON b.id = t.bill_id
     JOIN users u ON u.id = b.customer_id
     JOIN cards c ON c.id = b.card_id
     -- out: the worker who paid the card bill; in: the bill's current worker (none before one is assigned)
     LEFT JOIN users w ON w.id = COALESCE(t.worker_id, b.worker_id)
     WHERE (CAST(:from AS timestamptz) IS NULL OR t.created_at >= :from)
     ORDER BY t.created_at, t.id`,
    { replacements: { accountId, from: periodStart(period) }, type: QueryTypes.SELECT }
  );

  return toCsv([
    ['Date', 'Type', 'Customer', 'Card', 'Worker', 'Worker mobile', 'Reference ID', 'Status', 'In (Rs)', 'Out (Rs)'],
    ...rows.map((t) => {
      const amount = toRupees(Number(t.amount_paise)).toFixed(2);
      return [
        indiaDateTime.format(t.created_at),
        t.direction === 'in' ? 'Customer payment' : 'Card bill paid',
        t.customer_name,
        `${t.card_name} ${t.card_last4}`,
        t.worker_name,
        t.worker_mobile,
        t.reference_id,
        t.status,
        t.direction === 'in' ? amount : '',
        t.direction === 'out' ? amount : '',
      ];
    }),
  ]);
}

// The BOM makes Excel read the file as UTF-8.
const toCsv = (lines) => `\uFEFF${lines.map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;

// Worker: the card bills they paid (their own proofs) in the period, oldest first. No account balances.
async function exportWorkerProofs(workerId, period) {
  const rows = await sequelize.query(
    `SELECT p.created_at, p.amount_paise, p.reference_id, p.status, u.name AS customer_name,
            c.name AS card_name, c.last4 AS card_last4, a.name AS account_name
     FROM worker_proofs p
     JOIN bills b ON b.id = p.bill_id
     JOIN users u ON u.id = b.customer_id
     JOIN cards c ON c.id = b.card_id
     JOIN accounts a ON a.id = p.paid_from_account_id
     WHERE p.worker_id = :workerId AND (CAST(:from AS timestamptz) IS NULL OR p.created_at >= :from)
     ORDER BY p.created_at, p.id`,
    { replacements: { workerId, from: periodStart(period) }, type: QueryTypes.SELECT }
  );
  return toCsv([
    ['Date', 'Customer', 'Card', 'Paid from', 'Reference ID', 'Status', 'Amount (Rs)'],
    ...rows.map((t) => [
      indiaDateTime.format(t.created_at),
      t.customer_name,
      `${t.card_name} ${t.card_last4}`,
      t.account_name,
      t.reference_id,
      t.status,
      toRupees(Number(t.amount_paise)).toFixed(2),
    ]),
  ]);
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
// Worker: active accounts with their balances (read-only; also the "paid from" list).
async function listForWorker() {
  const rows = await Account.findAll({ where: { status: 'active' }, order: [['name', 'ASC'], ['id', 'ASC']] });
  return rows.map((a) => ({ id: a.id, name: a.name, bankName: a.bankName ?? null, accountLast4: a.accountLast4 ?? null, upiId: a.upiId ?? null, ...serialize.money('balance', a.balancePaise) }));
}

module.exports = { list, get, exportTransactions, exportWorkerProofs, periodStart, toCsv, indiaDateTime, create, update, setQr, readQr, listForWorker, move };
