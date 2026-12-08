// Money is handled as integer paise everywhere; rupees only at the edges (input/display).

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const grouped = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function toPaise(rupees) {
  const n = Number(rupees);
  if (!Number.isFinite(n)) throw new TypeError(`Invalid rupee amount: ${rupees}`);
  return Math.round(n * 100);
}

const toRupees = (paise) => paise / 100;

// 12345678 paise -> "₹1,23,456.78"
const formatINR = (paise) => inr.format(toRupees(paise));

// 12345678 paise -> "1,23,456.78" (Indian lakh/crore grouping, no symbol)
const formatIndian = (paise) => grouped.format(toRupees(paise));

// Charge = amount × percent / 100, rounded to the nearest rupee, half up (decision 6).
// Percent is in basis points (1.5% = 150) so the whole calculation is integer math:
//   rupees = amount_paise × bps / 1 000 000 → round half up → × 100 paise.
function chargePaise(amountPaise, rateBps) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) throw new RangeError('amountPaise must be a positive integer');
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10000) throw new RangeError('rateBps must be 0–10000');
  return Math.floor((amountPaise * rateBps + 500000) / 1000000) * 100;
}

// "1.75" → 175 basis points. Accepts at most 2 decimals.
function percentToBps(percent) {
  const bps = Math.round(Number(percent) * 100);
  if (!Number.isFinite(bps) || Math.abs(Number(percent) * 100 - bps) > 1e-6) throw new RangeError(`Invalid percent: ${percent}`);
  return bps;
}

module.exports = { toPaise, toRupees, formatINR, formatIndian, chargePaise, percentToBps };
