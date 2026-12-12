// Concurrency on customer payments under real parallel transactions.
const { db, resetDb } = require('../helpers/db');
const fx = require('../helpers/fixtures');
const wallet = require('../../src/services/wallet');
const payments = require('../../src/services/billCycle/payments');
const { findWalletMismatches } = require('../../scripts/reconcile-wallet');

const PNG = { buffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), ext: 'png' };
let g, adminCtx, customerCtx;

beforeEach(async () => {
  await resetDb();
  payments.settings.partPayments = false;
  g = await fx.graph();
  await g.bill.update({ status: 'due', workerId: g.worker.id, taskStatus: 'verified' });
  const proof = await fx.proof({ billId: g.bill.id, workerId: g.worker.id, accountId: g.account.id }, { status: 'approved', reviewedBy: g.admin.id, reviewedAt: new Date() });
  await db.sequelize.transaction((t) =>
    wallet.record({ customerId: g.customer.userId, billId: g.bill.id, type: 'bill_paid', amountPaise: -g.bill.totalPaise, workerProofId: proof.id }, t));
  adminCtx = { actor: { type: 'admin', id: g.admin.id }, requestId: null };
  customerCtx = { actor: { type: 'customer', id: g.customer.userId }, requestId: null };
});

const input = (referenceId) => ({ amount: 45908, accountId: g.account.id, referenceId });

it('two approvals of one payment at once: one wins, the wallet goes down once', async () => {
  const p = await payments.submit(g.customer.userId, g.bill.id, input('UPI0001'), PNG, customerCtx);
  const results = await Promise.allSettled([payments.approve(p.id, adminCtx), payments.approve(p.id, adminCtx)]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected').reason.code).toBe('INVALID_STATE');
  expect((await db.Customer.findByPk(g.customer.userId)).walletBalancePaise).toBe(0);
  expect(await findWalletMismatches(db.sequelize)).toEqual([]);
});

it('two uploads for one bill at once: one is saved, the other is told one is under review', async () => {
  const results = await Promise.allSettled([
    payments.submit(g.customer.userId, g.bill.id, input('UPI0002'), PNG, customerCtx),
    payments.submit(g.customer.userId, g.bill.id, input('UPI0003'), PNG, customerCtx),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected').reason.code).toBe('INVALID_STATE');
});

it('approve and reject racing on one payment: exactly one applies', async () => {
  const p = await payments.submit(g.customer.userId, g.bill.id, input('UPI0004'), PNG, customerCtx);
  const results = await Promise.allSettled([payments.approve(p.id, adminCtx), payments.reject(p.id, 'Blurry image', adminCtx)]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await findWalletMismatches(db.sequelize)).toEqual([]);
});
