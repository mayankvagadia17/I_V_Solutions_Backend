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

module.exports = { order, pageOptions, listResult, userSearch };
