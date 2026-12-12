const { db, resetDb } = require('../helpers/db');
const f = require('../helpers/fixtures');
const { findWalletMismatches } = require('../../scripts/reconcile-wallet');

describe('wallet reconciliation', () => {
  beforeEach(resetDb);

  it('passes when the stored balance equals the sum of entries, and flags a mismatch', async () => {
    const g = await f.graph();
    const p = await f.proof({ billId: g.bill.id, workerId: g.worker.id, accountId: g.account.id });
    await db.sequelize.transaction(async (transaction) => {
      await db.WalletEntry.create(
        { customerId: g.customer.userId, billId: g.bill.id, type: 'bill_paid', amountPaise: -4590800, balanceAfterPaise: -4590800, workerProofId: p.id },
        { transaction }
      );
      await g.customer.update({ walletBalancePaise: -4590800 }, { transaction });
    });
    await f.customer(); // a customer with no entries and a zero balance is fine too
    expect(await findWalletMismatches(db.sequelize)).toEqual([]);

    await g.customer.update({ walletBalancePaise: 100 });
    expect(await findWalletMismatches(db.sequelize)).toEqual([
      { customerId: g.customer.userId, storedPaise: 100, ledgerPaise: -4590800 },
    ]);
  });
});
