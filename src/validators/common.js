const Joi = require('joi');

const mobile = Joi.string()
  .pattern(/^[6-9][0-9]{9}$/)
  .messages({ 'string.pattern.base': '"{#label}" must be a 10-digit Indian mobile number' });

// 8–72 characters (bcrypt uses at most 72 bytes), at least one letter and one digit.
const password = Joi.string()
  .min(8)
  .max(72)
  .pattern(/[A-Za-z]/, 'letter')
  .pattern(/[0-9]/, 'digit')
  .messages({ 'string.pattern.name': '"{#label}" must contain at least one {#name}' });

const name = Joi.string().trim().min(2).max(100);
const uuid = Joi.string().guid({ version: ['uuidv4', 'uuidv5', 'uuidv7'] });
const idParam = Joi.object({ id: uuid.required() });
const status = Joi.string().valid('active', 'inactive');
const last4 = Joi.string().pattern(/^[0-9]{4}$/).messages({ 'string.pattern.base': '"{#label}" must be exactly 4 digits' });
const reason = Joi.string().trim().min(3).max(500);
// A calendar date "YYYY-MM-DD" (isoDate() would rewrite it to a full timestamp).
const date = Joi.string()
  .pattern(/^\d{4}-\d{2}-\d{2}$/)
  .custom((v, h) => (new Date(`${v}T00:00:00Z`).toISOString().startsWith(v) ? v : h.error('date.base')))
  .messages({ 'string.pattern.base': '"{#label}" must be YYYY-MM-DD', 'date.base': '"{#label}" is not a real date' });

// At most 2 decimals. Joi's precision() would silently round with convert on, so check instead.
const twoDecimals = (value, helpers) =>
  Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 ? value : helpers.error('number.precision', { limit: 2 });

// Money comes in as rupees (decision 16) and is turned into paise by the service.
const rupees = Joi.number().min(0).max(1e9).custom(twoDecimals);
const billAmount = rupees.greater(0);
const percent = Joi.number().min(0).max(100).custom(twoDecimals);

// Shared list query: page, pageSize (max 100), a whitelisted sort ("name" or "-name"), plus per-endpoint filters.
const listQuery = (sortFields, filters = {}, defaultSort = '-createdAt') =>
  Joi.object({
    page: Joi.number().integer().min(1).max(10000).default(1), // bounds the OFFSET a request can force
    pageSize: Joi.number().integer().min(1).max(100).default(20),
    sort: Joi.string()
      .valid(...sortFields.flatMap((f) => [f, `-${f}`]))
      .default(defaultSort),
    ...filters,
  });

const search = Joi.string().trim().min(1).max(100);

// Bank / UPI reference IDs are stored trimmed and uppercased (decision 12; a DB CHECK enforces it).
const referenceId = Joi.string().trim().uppercase().min(4).max(40).pattern(/^[A-Z0-9][A-Z0-9/_.-]*$/)
  .messages({ 'string.pattern.base': '"{#label}" may contain only letters, digits and / _ . -' });

// A moment that has already happened (5 minutes' grace for a phone clock running ahead).
const pastMoment = Joi.date().iso().custom((v, h) => (v.getTime() <= Date.now() + 5 * 60 * 1000 ? v : h.error('date.max', { limit: 'now' })));

// India-time dates from..to, both optional; "to" must not be before "from".
const dateRange = (schema) => schema.keys({ from: date, to: date }).custom((v, h) =>
  v.from && v.to && v.to < v.from ? h.message({ custom: '"to" must be on or after "from"' }) : v);

const billStatus = Joi.string().valid('waiting_for_approval', 'declined', 'with_worker', 'proof_to_review', 'due', 'overdue', 'paid');
const month = Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/).messages({ 'string.pattern.base': '"{#label}" must be YYYY-MM' });
const BILL_SORT = ['createdAt', 'bankDueDate', 'repayDueDate', 'total'];

// Own alerts, newest first; ?unread=true for unread only.
const alertsQuery = listQuery(['createdAt'], { unread: Joi.boolean() }, '-createdAt');

// Bank name, last 4 digits and who holds the card: all required when a customer or worker types one in.
const newCard = Joi.object({
  name: Joi.string().trim().min(2).max(60).required(),
  last4: last4.required(),
  holderName: name.required(),
  holderMobile: mobile.required(),
});

// Download period for CSV exports.
const exportPeriod = Joi.object({ period: Joi.string().valid('today', 'week', 'month', 'all').default('all') });
// A customer's wallet ledger, newest first.
const walletQuery = listQuery(['createdAt'], {}, '-createdAt');

// For actions that take no body (approve): anything sent is an unknown field.
const noBody = Joi.object({});

module.exports = { mobile, password, name, uuid, idParam, status, last4, reason, date, rupees, billAmount, percent, listQuery, search, referenceId, pastMoment, dateRange, noBody, billStatus, month, BILL_SORT, alertsQuery, newCard, exportPeriod, walletQuery };
