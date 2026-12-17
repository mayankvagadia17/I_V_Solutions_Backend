// API shapes for business records. Money leaves as paise plus a formatted rupee string.
const { formatINR } = require('./money');

const money = (field, paise) => ({ [`${field}Paise`]: paise, [field]: formatINR(paise) });

const card = (c) => ({
  id: c.id,
  customerId: c.customerId,
  name: c.name,
  last4: c.last4,
  holderName: c.holderName ?? null,
  holderMobile: c.holderMobile ?? null,
  chargeRateBps: c.chargeRateBps,
  chargePercent: c.chargeRateBps / 100,
  status: c.status,
  createdAt: c.createdAt,
});

const bill = (b) => ({
  id: b.id,
  customerId: b.customerId,
  cardId: b.cardId,
  ...(b.card && { card: cardOf(b) }),
  workerId: b.workerId ?? null,
  ...(b.worker && { worker: { id: b.worker.id, name: b.worker.name } }),
  ...(b.customer?.user && { customer: { id: b.customerId, name: b.customer.user.name, mobile: b.customer.user.mobile } }),
  status: b.status,
  taskStatus: b.taskStatus ?? null,
  declineReason: b.declineReason ?? null,
  ...money('amount', b.amountPaise),
  chargeRateBps: b.chargeRateBps,
  ...money('charge', b.chargePaise),
  ...money('fee', b.feePaise ?? 0), // flat fee per bill
  ...money('total', b.totalPaise),
  ...money('creditApplied', b.creditAppliedPaise ?? 0), // wallet credit used on this bill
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

// Holder details only where the query loaded them (bill views for the customer and admin).
const cardOf = (b) =>
  b.card && {
    name: b.card.name,
    last4: b.card.last4,
    ...(b.card.holderName !== undefined && { holderName: b.card.holderName, holderMobile: b.card.holderMobile }),
  };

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

// Admin review lists also load the wallet balance: what the customer owes now, before this payment.
const paymentCustomer = (c) => ({
  name: c?.user?.name ?? null,
  ...(c?.walletBalancePaise !== undefined && money('walletBalance', c.walletBalancePaise)),
});

// The screenshot key never leaves the API; admins open it through screenshotUrl.
const payment = (p) => ({
  id: p.id,
  billId: p.billId,
  customerId: p.customerId,
  accountId: p.accountId,
  ...(p.account && { account: { id: p.account.id, name: p.account.name } }),
  ...(p.bill && { bill: { ...money('total', p.bill.totalPaise), status: p.bill.status, repayDueDate: p.bill.repayDueDate, card: cardOf(p.bill), customer: paymentCustomer(p.bill.customer) } }),
  ...money('amount', p.amountPaise),
  referenceId: p.referenceId,
  status: p.status,
  rejectReason: p.rejectReason ?? null,
  reviewedAt: p.reviewedAt ?? null,
  createdAt: p.createdAt,
});

const adminPayment = (p) => ({ ...payment(p), screenshotUrl: `/api/v1/admin/payments/${p.id}/screenshot` });

// What the customer sees on the pay screen: where to send money. The QR image comes from the customer route.
const payAccount = (a) => ({
  id: a.id,
  name: a.name,
  holderName: a.holderName,
  bankName: a.bankName ?? null,
  accountLast4: a.accountLast4 ?? null,
  upiId: a.upiId ?? null,
  qrUrl: a.qrKey ? `/api/v1/customer/accounts/${a.id}/qr` : null,
});

// One wallet ledger line. amount is signed: + bill paid for the customer, − payment received.
const walletEntry = (e) => ({
  id: e.id,
  type: e.type,
  billId: e.billId,
  ...(e.bill && { card: cardOf(e.bill) }),
  ...money('amount', e.amountPaise),
  ...money('balanceAfter', e.balanceAfterPaise),
  createdAt: e.createdAt,
});

// A customer's view of their own bill: no worker or task details.
const customerBill = (b) => {
  const { workerId, worker, customer, taskStatus, ...rest } = bill(b); // eslint-disable-line no-unused-vars
  return rest;
};

const notification = (n) => ({
  id: n.id,
  type: n.type,
  title: n.title,
  body: n.body,
  data: n.data,
  read: Boolean(n.readAt),
  readAt: n.readAt ?? null,
  createdAt: n.createdAt,
});

const auditLog = (a) => ({
  id: a.id,
  actorType: a.actorType,
  actor: a.actor ? { id: a.actor.id, name: a.actor.name, role: a.actor.role } : null,
  action: a.action,
  entityType: a.entityType,
  entityId: a.entityId,
  before: a.before,
  after: a.after,
  reason: a.reason ?? null,
  requestId: a.requestId ?? null,
  createdAt: a.createdAt,
});

module.exports = { money, card, bill, account, task, proof, adminProof, payment, adminPayment, payAccount, walletEntry, notification, auditLog, customerBill };
