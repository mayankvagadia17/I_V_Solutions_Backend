// Database-level guarantees. { validate: false } skips model validation so the DB itself is tested.
const { db, resetDb } = require('../helpers/db');
const f = require('../helpers/fixtures');

const CHECK = '23514';
const UNIQUE = '23505';
const FK = '23503';
const RAISE = 'P0001';
const NV = { validate: false };

const pgCode = async (promise) => {
  try {
    await promise;
  } catch (err) {
    return err.parent?.code ?? err.original?.code ?? err.name;
  }
  return 'no error';
};

let g;
beforeEach(async () => {
  await resetDb();
  g = await f.graph();
});

describe('users', () => {
  it('rejects a bad mobile, duplicate mobile and unknown role', async () => {
    expect(await pgCode(f.user('admin', { mobile: '1234567890' }))).toBe(CHECK);
    expect(await pgCode(f.user('admin', { mobile: g.admin.mobile }))).toBe(UNIQUE);
    expect(await pgCode(db.User.create({ role: 'viewer', name: 'A', mobile: '9000011111', passwordHash: 'x' }, NV))).toBe(CHECK);
  });

  it('hides passwordHash unless the withPassword scope is used', async () => {
    const plain = await db.User.findByPk(g.admin.id);
    expect(plain.toJSON()).not.toHaveProperty('passwordHash');
    const withPw = await db.User.scope('withPassword').findByPk(g.admin.id);
    expect(withPw.passwordHash).toHaveLength(60);
  });
});

describe('cards and customers', () => {
  it('only accepts 4 digits and a 0–100% rate', async () => {
    expect(await pgCode(f.card(g.customer.userId, { last4: 'ab12', name: 'X' }).catch((e) => { throw e; }))).toBe('SequelizeValidationError');
    expect(await pgCode(db.Card.create({ customerId: g.customer.userId, name: 'X', last4: 'ab12', chargeRateBps: 1 }, NV))).toBe(CHECK);
    expect(await pgCode(db.Card.create({ customerId: g.customer.userId, name: 'Y', last4: '1111', chargeRateBps: 10001 }, NV))).toBe(CHECK);
    expect(await pgCode(f.card(g.customer.userId))).toBe(UNIQUE); // same name + last4 for the same customer
  });

  it('lets a wallet balance go negative (owes) or positive (credit)', async () => {
    expect(await pgCode(g.customer.update({ walletBalancePaise: -1 }))).toBe('no error'); // − owes, + credit
  });
});

describe('bills', () => {
  const base = () => ({ customerId: g.customer.userId, cardId: g.card.id, createdBy: g.admin.id });

  it('rejects zero amounts, a wrong total, unknown status and a task without a worker', async () => {
    expect(await pgCode(f.bill(base(), { amountPaise: 0, totalPaise: 67800 }))).toBe(CHECK);
    expect(await pgCode(f.bill(base(), { totalPaise: 1 }))).toBe(CHECK);
    expect(await pgCode(f.bill(base(), { status: 'cancelled' }))).toBe(CHECK);
    expect(await pgCode(f.bill(base(), { taskStatus: 'to_pay' }))).toBe(CHECK);
    expect(await pgCode(f.bill(base(), { cardId: '00000000-0000-4000-8000-000000000999' }))).toBe(FK);
  });

  it('returns money as integer numbers and loads associations', async () => {
    await g.bill.update({ workerId: g.worker.id, taskStatus: 'to_pay' });
    const b = await db.Bill.findByPk(g.bill.id, { include: ['card', 'worker', { association: 'customer', include: ['user'] }] });
    expect(b.totalPaise).toBe(4590800);
    expect(b.card.last4).toBe('4821');
    expect(b.worker.id).toBe(g.worker.id);
    expect(b.customer.user.role).toBe('customer');
  });
});

describe('reference IDs and review rules', () => {
  const ids = () => ({ billId: g.bill.id, workerId: g.worker.id, accountId: g.account.id, customerId: g.customer.userId });

  it('worker proof reference IDs are unique and stored uppercase', async () => {
    await f.proof(ids(), { referenceId: 'HDFC2612051234', status: 'rejected', rejectReason: 'blurry', reviewedBy: g.admin.id, reviewedAt: new Date() });
    expect(await pgCode(f.proof(ids(), { referenceId: 'HDFC2612051234' }))).toBe(UNIQUE);
    expect(await pgCode(f.proof(ids(), { referenceId: 'hdfc999' }))).toBe(CHECK);
    expect(await pgCode(f.proof(ids(), { referenceId: ' HDFC998' }))).toBe(CHECK);
  });

  it('allows only one proof waiting for review per bill', async () => {
    await f.proof(ids());
    expect(await pgCode(f.proof(ids()))).toBe(UNIQUE);
  });

  it('needs a reason to reject and reviewer fields once reviewed', async () => {
    expect(await pgCode(f.proof(ids(), { status: 'rejected', reviewedBy: g.admin.id, reviewedAt: new Date() }))).toBe(CHECK);
    expect(await pgCode(f.proof(ids(), { status: 'approved' }))).toBe(CHECK);
  });

  it('customer payment reference IDs are unique; one under review per bill', async () => {
    await f.payment(ids(), { referenceId: '434512876901' });
    expect(await pgCode(f.payment(ids(), { referenceId: '434512876901', status: 'rejected', rejectReason: 'x', reviewedBy: g.admin.id, reviewedAt: new Date() }))).toBe(UNIQUE);
    expect(await pgCode(f.payment(ids()))).toBe(UNIQUE);
  });
});

describe('wallet ledger', () => {
  it('enforces sign by type, one entry per source, and append-only rows', async () => {
    const p = await f.proof({ billId: g.bill.id, workerId: g.worker.id, accountId: g.account.id });
    const entry = { customerId: g.customer.userId, billId: g.bill.id, workerProofId: p.id, balanceAfterPaise: -4590800 };

    expect(await pgCode(db.WalletEntry.create({ ...entry, type: 'bill_paid', amountPaise: 4590800 }))).toBe(CHECK);
    expect(await pgCode(db.WalletEntry.create({ ...entry, type: 'payment_received', amountPaise: 4590800 }))).toBe(CHECK);

    const ok = await db.WalletEntry.create({ ...entry, type: 'bill_paid', amountPaise: -4590800 });
    expect(await pgCode(db.WalletEntry.create({ ...entry, type: 'bill_paid', amountPaise: -4590800 }))).toBe(UNIQUE);
    expect(await pgCode(ok.update({ amountPaise: 1 }))).toBe(RAISE);
    expect(await pgCode(ok.destroy())).toBe(RAISE);
  });
});

describe('audit log', () => {
  it('needs an actor unless the system acts, and is append-only', async () => {
    const row = { action: 'bill.created', entityType: 'bill', entityId: g.bill.id };
    expect(await pgCode(db.AuditLog.create({ ...row, actorType: 'admin' }))).toBe(CHECK);
    const log = await db.AuditLog.create({ ...row, actorType: 'system' });
    expect(await pgCode(log.update({ action: 'x' }))).toBe(RAISE);
    expect(await pgCode(log.destroy())).toBe(RAISE);
  });
});
