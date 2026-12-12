// Concurrency and the wallet ledger under real parallel transactions.
const { db, resetDb } = require('../helpers/db');
const fx = require('../helpers/fixtures');
const proofs = require('../../src/services/billCycle/proofs');
const wallet = require('../../src/services/wallet');
const { findWalletMismatches } = require('../../scripts/reconcile-wallet');

const PNG = { buffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), ext: 'png' };
let g, ctx;

beforeEach(async () => {
  await resetDb();
  g = await fx.graph();
  await g.bill.update({ status: 'with_worker', workerId: g.worker.id, taskStatus: 'to_pay' });
  ctx = { actor: { type: 'admin', id: g.admin.id }, requestId: null };
});

const workerCtx = () => ({ actor: { type: 'worker', id: g.worker.id }, requestId: null });
const input = (referenceId) => ({ amount: 45230, paidFromAccountId: g.account.id, referenceId, paidAt: new Date() });
const newBill = () =>
  fx.bill({ customerId: g.customer.userId, cardId: g.card.id, createdBy: g.admin.id }, { status: 'with_worker', workerId: g.worker.id, taskStatus: 'to_pay' });

it('two simultaneous approvals of one proof: one wins, the wallet goes up once', async () => {
  const { proof } = await proofs.submit(g.worker.id, g.bill.id, input('REF0001'), PNG, workerCtx());
  const results = await Promise.allSettled([proofs.approve(proof.id, ctx), proofs.approve(proof.id, ctx)]);

  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected').reason.code).toBe('INVALID_STATE');
  expect(await db.WalletEntry.count()).toBe(1);
  expect((await db.Customer.findByPk(g.customer.userId)).walletBalancePaise).toBe(-4590800);
});

it('approve and reject racing on one proof: exactly one applies', async () => {
  const { proof } = await proofs.submit(g.worker.id, g.bill.id, input('REF0002'), PNG, workerCtx());
  const results = await Promise.allSettled([proofs.approve(proof.id, ctx), proofs.reject(proof.id, 'Blurry image', ctx)]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await findWalletMismatches(db.sequelize)).toEqual([]);
});

it('the same reference ID on two bills at once: one 201, one DUPLICATE_REFERENCE', async () => {
  const other = await newBill();
  const results = await Promise.allSettled([
    proofs.submit(g.worker.id, g.bill.id, input('SAMEREF1'), PNG, workerCtx()),
    proofs.submit(g.worker.id, other.id, input('SAMEREF1'), PNG, workerCtx()),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected').reason.code).toBe('DUPLICATE_REFERENCE');
});

it('two bills of one customer approved at once: the balance adds both, entries chain balance_after', async () => {
  const other = await newBill();
  const a = await proofs.submit(g.worker.id, g.bill.id, input('PAR0001'), PNG, workerCtx());
  const b = await proofs.submit(g.worker.id, other.id, input('PAR0002'), PNG, workerCtx());
  await Promise.all([proofs.approve(a.proof.id, ctx), proofs.approve(b.proof.id, ctx)]);

  expect((await db.Customer.findByPk(g.customer.userId)).walletBalancePaise).toBe(-2 * 4590800);
  const entries = await db.WalletEntry.findAll({ order: [['balanceAfterPaise', 'DESC']] });
  expect(entries.map((e) => e.balanceAfterPaise)).toEqual([-4590800, -2 * 4590800]);
  expect(await findWalletMismatches(db.sequelize)).toEqual([]);
});

it('wallet.record refuses to run outside a transaction', async () => {
  await expect(wallet.record({ customerId: g.customer.userId })).rejects.toThrow('inside the caller transaction');
});
