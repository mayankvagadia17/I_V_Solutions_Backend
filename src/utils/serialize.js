// API shapes for business records. Money leaves as paise plus a formatted rupee string.
const { formatINR } = require('./money');

const money = (field, paise) => ({ [`${field}Paise`]: paise, [field]: formatINR(paise) });

const card = (c) => ({
  id: c.id,
  customerId: c.customerId,
  name: c.name,
  last4: c.last4,
  chargeRateBps: c.chargeRateBps,
  chargePercent: c.chargeRateBps / 100,
  status: c.status,
  createdAt: c.createdAt,
});

const bill = (b) => ({
  id: b.id,
  customerId: b.customerId,
  cardId: b.cardId,
  ...(b.card && { card: { name: b.card.name, last4: b.card.last4 } }),
  workerId: b.workerId ?? null,
  ...(b.worker && { worker: { id: b.worker.id, name: b.worker.name } }),
  status: b.status,
  taskStatus: b.taskStatus ?? null,
  declineReason: b.declineReason ?? null,
  ...money('amount', b.amountPaise),
  chargeRateBps: b.chargeRateBps,
  ...money('charge', b.chargePaise),
  ...money('total', b.totalPaise),
  bankDueDate: b.bankDueDate,
  repayDueDate: b.repayDueDate,
  approvedAt: b.approvedAt ?? null,
  assignedAt: b.assignedAt ?? null,
  createdAt: b.createdAt,
});

// The stored QR key never leaves the API; the image is served by an authenticated endpoint.
const account = (a) => ({
  id: a.id,
  name: a.name,
  holderName: a.holderName,
  bankName: a.bankName ?? null,
  accountLast4: a.accountLast4 ?? null,
  upiId: a.upiId ?? null,
  qrUrl: a.qrKey ? `/api/v1/admin/accounts/${a.id}/qr` : null,
  ...money('balance', a.balancePaise),
  status: a.status,
  createdAt: a.createdAt,
  updatedAt: a.updatedAt,
});

const cardOf = (b) => b.card && { name: b.card.name, last4: b.card.last4 };

// A worker's view of a bill: what to pay at the bank (no charge, no wallet).
const task = (b) => ({
  id: b.id,
  taskStatus: b.taskStatus,
  billStatus: b.status,
  ...money('amount', b.amountPaise),
  bankDueDate: b.bankDueDate,
  card: cardOf(b),
  customer: { name: b.customer?.user?.name ?? null },
  assignedAt: b.assignedAt ?? null,
  lastRejectReason: b.get?.('lastRejectReason') ?? null,
});

// The screenshot key never leaves the API; admins open it through screenshotUrl.
const proof = (p) => ({
  id: p.id,
  billId: p.billId,
  workerId: p.workerId,
  ...(p.worker && { worker: { id: p.worker.id, name: p.worker.name } }),
  paidFromAccountId: p.paidFromAccountId,
  ...(p.paidFromAccount && { paidFromAccount: { id: p.paidFromAccount.id, name: p.paidFromAccount.name } }),
  ...(p.bill && { bill: { ...money('amount', p.bill.amountPaise), bankDueDate: p.bill.bankDueDate, card: cardOf(p.bill), customer: { name: p.bill.customer?.user?.name ?? null } } }),
  ...money('amount', p.amountPaise),
  referenceId: p.referenceId,
  paidAt: p.paidAt,
  note: p.note ?? null,
  status: p.status,
  rejectReason: p.rejectReason ?? null,
  reviewedAt: p.reviewedAt ?? null,
  createdAt: p.createdAt,
});

const adminProof = (p) => ({ ...proof(p), screenshotUrl: `/api/v1/admin/proofs/${p.id}/screenshot` });

module.exports = { money, card, bill, account, task, proof, adminProof };
