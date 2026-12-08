// List helpers: the one list shape { data, page, pageSize, total }.
const { Op } = require('sequelize');

// "-createdAt" → [['createdAt', 'DESC']]. `columns` maps an API sort field to a Sequelize order key.
function order(sort, columns = {}) {
  const desc = sort.startsWith('-');
  const field = desc ? sort.slice(1) : sort;
  return [[...[].concat(columns[field] ?? field), desc ? 'DESC' : 'ASC']];
}

const pageOptions = ({ page, pageSize }) => ({ limit: pageSize, offset: (page - 1) * pageSize });

const listResult = ({ page, pageSize }, rows, total, map) => ({ data: rows.map(map), page, pageSize, total });

// Escapes LIKE wildcards in user search text.
const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

// Users search: part of the name (any case) or the start of the mobile number.
// ponytail: '%name%' scans the table; add a pg_trgm index if customer lists get large.
const userSearch = (search) =>
  search && { [Op.or]: [{ name: { [Op.iLike]: `%${likeEscape(search)}%` } }, { mobile: { [Op.like]: `${likeEscape(search)}%` } }] };

// India-time dates from..to (both included, either optional) as a timestamp filter, or undefined.
// India has no daylight saving, so a fixed +05:30 offset gives each day's bounds.
const DAY_MS = 24 * 60 * 60 * 1000;
const indiaDayStart = (date) => new Date(`${date}T00:00:00+05:30`);
function indiaDateRange(from, to) {
  const range = {
    ...(from && { [Op.gte]: indiaDayStart(from) }),
    ...(to && { [Op.lt]: new Date(indiaDayStart(to).getTime() + DAY_MS) }),
  };
  return Reflect.ownKeys(range).length ? range : undefined;
}

module.exports = { order, pageOptions, listResult, userSearch, indiaDateRange };
