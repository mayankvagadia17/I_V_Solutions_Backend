const ROLES = Object.freeze({ ADMIN: 'admin', WORKER: 'worker', CUSTOMER: 'customer' });

const BILL_STATUS = Object.freeze({
  WAITING_FOR_APPROVAL: 'waiting_for_approval',
  DECLINED: 'declined',
  WITH_WORKER: 'with_worker',
  PROOF_TO_REVIEW: 'proof_to_review',
  DUE: 'due',
  OVERDUE: 'overdue',
  PAID: 'paid',
});

const WORKER_TASK_STATUS = Object.freeze({
  TO_PAY: 'to_pay',
  PROOF_SENT: 'proof_sent',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
});

const CUSTOMER_PAYMENT_STATUS = Object.freeze({
  UNDER_REVIEW: 'under_review',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
});

const ACCOUNT_STATUS = Object.freeze({ ACTIVE: 'active', INACTIVE: 'inactive' });

module.exports = { ROLES, BILL_STATUS, WORKER_TASK_STATUS, CUSTOMER_PAYMENT_STATUS, ACCOUNT_STATUS };
