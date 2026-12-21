// A private CSV download: never cached by shared caches.
module.exports = (res, csv) =>
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="transactions.csv"', 'Cache-Control': 'private, no-store' }).send(csv);
