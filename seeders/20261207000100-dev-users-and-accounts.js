'use strict';

// Dev/demo data: 1 admin, 2 workers, 2 customers (one card each), 2 accounts.
// Fixed ids so `db:seed:undo` removes exactly these rows. Never runs in production.
const bcrypt = require('bcrypt');

const ID = {
  admin: '00000000-0000-4000-8000-000000000001',
  worker1: '00000000-0000-4000-8000-000000000011',
  worker2: '00000000-0000-4000-8000-000000000012',
  customer1: '00000000-0000-4000-8000-000000000021',
  customer2: '00000000-0000-4000-8000-000000000022',
  card1: '00000000-0000-4000-8000-000000000031',
  card2: '00000000-0000-4000-8000-000000000032',
  account1: '00000000-0000-4000-8000-000000000041',
  account2: '00000000-0000-4000-8000-000000000042',
};

module.exports = {
  async up(queryInterface) {
    if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data in production');
    const password = process.env.SEED_PASSWORD;
    if (!password || password.length < 8) throw new Error('Set SEED_PASSWORD (min 8 characters) in .env to seed users');

    const hash = await bcrypt.hash(password, 12);
    const now = new Date();
    const user = (id, role, name, mobile) => ({
      id, role, name, mobile, password_hash: hash, status: 'active', must_change_password: false, created_at: now, updated_at: now,
    });

    await queryInterface.bulkInsert('users', [
      user(ID.admin, 'admin', 'Suresh Mehta', '9876543210'),
      user(ID.worker1, 'worker', 'Imran Shaikh', '9123456780'),
      user(ID.worker2, 'worker', 'Priya Nair', '9123456781'),
      user(ID.customer1, 'customer', 'Ramesh Patel', '9988776655'),
      user(ID.customer2, 'customer', 'Anita Desai', '9988776644'),
    ]);
    await queryInterface.bulkInsert('customers', [
      { user_id: ID.customer1, wallet_balance_paise: 0, created_at: now, updated_at: now },
      { user_id: ID.customer2, wallet_balance_paise: 0, created_at: now, updated_at: now },
    ]);
    await queryInterface.bulkInsert('cards', [
      { id: ID.card1, customer_id: ID.customer1, name: 'HDFC Millennia', last4: '4821', charge_rate_bps: 150, status: 'active', created_at: now, updated_at: now },
      { id: ID.card2, customer_id: ID.customer2, name: 'ICICI Amazon Pay', last4: '7310', charge_rate_bps: 175, status: 'active', created_at: now, updated_at: now },
    ]);
    await queryInterface.bulkInsert('accounts', [
      { id: ID.account1, name: 'I V Solutions SBI Current', holder_name: 'Suresh Mehta', bank_name: 'SBI', account_last4: '7702', upi_id: 'ivsolutions@sbi', balance_paise: 0, status: 'active', created_at: now, updated_at: now },
      { id: ID.account2, name: 'I V Solutions HDFC Savings', holder_name: 'Suresh Mehta', bank_name: 'HDFC', account_last4: '3391', upi_id: 'ivsolutions.hdfc@hdfcbank', balance_paise: 0, status: 'active', created_at: now, updated_at: now },
    ]);
  },

  async down(queryInterface) {
    const { Op } = require('sequelize');
    await queryInterface.bulkDelete('cards', { id: [ID.card1, ID.card2] });
    await queryInterface.bulkDelete('customers', { user_id: [ID.customer1, ID.customer2] });
    await queryInterface.bulkDelete('accounts', { id: [ID.account1, ID.account2] });
    await queryInterface.bulkDelete('users', { id: { [Op.in]: [ID.admin, ID.worker1, ID.worker2, ID.customer1, ID.customer2] } });
  },
};
