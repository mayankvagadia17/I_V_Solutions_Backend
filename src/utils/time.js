// Business dates are India dates (Asia/Kolkata, UTC+05:30, no daylight saving). Timestamps stay UTC.
const { BUSINESS_TZ } = require('./constants');

const DAY_MS = 24 * 60 * 60 * 1000;
const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const pretty = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

// The India calendar date of a moment: "2026-12-08".
const indiaDate = (moment = new Date()) => ymd.format(moment);

// The UTC moment an India date starts: "2026-12-08" → 2026-12-07T18:30:00Z.
const indiaDayStart = (date) => new Date(`${date}T00:00:00+05:30`);

// "2026-12-08" + 3 → "2026-12-11" (calendar arithmetic, no time zone involved).
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

// "2026-12-20" → "20 Dec 2026"
const formatDate = (date) => pretty.format(new Date(`${date}T00:00:00Z`));

module.exports = { DAY_MS, indiaDate, indiaDayStart, addDays, formatDate };
