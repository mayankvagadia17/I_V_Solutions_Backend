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

const PROOF_STATUS = Object.freeze({ SUBMITTED: 'submitted', APPROVED: 'approved', REJECTED: 'rejected' });

const ACCOUNT_STATUS = Object.freeze({ ACTIVE: 'active', INACTIVE: 'inactive' });

// A worker's task is open until its proof is verified.
const OPEN_TASK_STATUSES = Object.freeze([WORKER_TASK_STATUS.TO_PAY, WORKER_TASK_STATUS.PROOF_SENT, WORKER_TASK_STATUS.REJECTED]);

// pg_advisory_xact_lock id held while choosing or deactivating a worker, so the two never interleave.
const ASSIGN_LOCK_ID = 7301;

// "9:00 AM" rules and report date ranges are in India time; timestamps are stored in UTC.
const BUSINESS_TZ = 'Asia/Kolkata';

module.exports = {
  ROLES, BILL_STATUS, WORKER_TASK_STATUS, CUSTOMER_PAYMENT_STATUS, PROOF_STATUS, ACCOUNT_STATUS,
  OPEN_TASK_STATUSES, ASSIGN_LOCK_ID, BUSINESS_TZ,
};
