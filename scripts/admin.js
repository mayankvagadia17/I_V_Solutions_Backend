// Admin accounts are managed only from the server shell, never through the API (decision 17):
// only someone with server access can add an admin, reset an admin's password or switch one off.
//
//   npm run admin:create     -- --name "Suresh Mehta" --mobile 9876543210
//   npm run admin:reset      -- --mobile 9876543210     (forgot password: new temporary password)
//   npm run admin:deactivate -- --mobile 9876543210     (refused for the last active admin)
//   npm run admin:activate   -- --mobile 9876543210
//
// create and reset ask for a temporary password (hidden, never in shell history), which must be changed
// at the next sign-in. Without a terminal (CI, pipes) it is read from the first line of stdin.
// Every command is audited with actor "system".
const readline = require('readline');
const { parseArgs } = require('util');
const Joi = require('joi');
const bcrypt = require('bcrypt');
const { UniqueConstraintError } = require('sequelize');

const deps = () => ({
  env: require('../src/config/env'),
  ...require('../src/models'),
  audit: require('../src/services/audit'),
  ...require('../src/services/users/serialize'),
  common: require('../src/validators/common'),
});

function check(input, keys) {
  const { common } = deps();
  const schema = Joi.object(Object.fromEntries(keys.map((k) => [k, common[k].required()])));
  const { value, error } = schema.validate(input, { abortEarly: false });
  if (error) throw new Error(error.details.map((d) => d.message).join('; '));
  return value;
}

async function lockAdmin(mobile, transaction) {
  const { User } = deps();
  const admin = await User.findOne({ where: { role: 'admin', mobile }, transaction, lock: transaction.LOCK.UPDATE });
  if (!admin) throw new Error(`No admin with mobile ${mobile}`);
  return admin;
}

async function createAdmin(input) {
  const { name, mobile, password } = check(input, ['name', 'mobile', 'password']);
  const { env, sequelize, User, audit, toPublicUser } = deps();
  const passwordHash = await bcrypt.hash(password, env.BCRYPT_COST);
  try {
    return await sequelize.transaction(async (transaction) => {
      const user = await User.create({ role: 'admin', name, mobile, passwordHash, mustChangePassword: true }, { transaction });
      const after = toPublicUser(user);
      await audit.record({ actor: audit.SYSTEM, action: 'admin.created', entityType: 'user', entityId: user.id, after }, transaction);
      return after;
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw new Error('This mobile number is already registered', { cause: err });
    throw err;
  }
}

// Forgot password: new temporary password, old tokens revoked, lockout cleared.
async function resetAdmin(input) {
  const { mobile, password } = check(input, ['mobile', 'password']);
  const { env, sequelize, audit, toPublicUser } = deps();
  const passwordHash = await bcrypt.hash(password, env.BCRYPT_COST);
  return sequelize.transaction(async (transaction) => {
    const admin = await lockAdmin(mobile, transaction);
    const pick = (u) => ({ mustChangePassword: u.mustChangePassword, tokenVersion: u.tokenVersion, lockedUntil: u.lockedUntil });
    const before = pick(admin);
    await admin.update({ passwordHash, mustChangePassword: true, tokenVersion: admin.tokenVersion + 1, failedLoginCount: 0, lockedUntil: null }, { transaction });
    await audit.record({ actor: audit.SYSTEM, action: 'user.password_reset', entityType: 'user', entityId: admin.id, before, after: pick(admin) }, transaction);
    return toPublicUser(admin);
  });
}

// Deactivating revokes the admin's tokens. The last active admin can never be switched off.
async function setAdminStatus(input, status) {
  const { mobile } = check(input, ['mobile']);
  const { sequelize, User, audit, toPublicUser } = deps();
  return sequelize.transaction(async (transaction) => {
    // Lock every active admin, so two deactivations at once cannot leave none.
    const active = await User.findAll({ where: { role: 'admin', status: 'active' }, attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });
    const admin = await lockAdmin(mobile, transaction);
    if (admin.status === status) throw new Error(`This admin is already ${status}`);
    if (status === 'inactive' && active.length === 1) throw new Error('This is the last active admin: create another admin first');

    const before = toPublicUser(admin);
    await admin.update({ status, ...(status === 'inactive' && { tokenVersion: admin.tokenVersion + 1 }) }, { transaction });
    const after = toPublicUser(admin);
    await audit.record({ actor: audit.SYSTEM, action: 'admin.updated', entityType: 'user', entityId: admin.id, before, after }, transaction);
    return after;
  });
}

// Reads one line without echoing it to the terminal.
function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    rl._writeToOutput = () => {}; // prompt already written; hide what is typed
  });
}

async function readPassword() {
  if (!process.stdin.isTTY) {
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    return text.split('\n')[0];
  }
  const first = await askHidden('Temporary password: ');
  const again = await askHidden('Repeat it: ');
  if (first !== again) throw new Error('The passwords do not match');
  return first;
}

const COMMANDS = {
  create: async (v) => `Admin created: ${(await createAdmin({ ...v, password: await readPassword() })).name}. They must change the password at first sign-in.`,
  reset: async (v) => `Password reset for ${(await resetAdmin({ ...v, password: await readPassword() })).name}. Their sessions are signed out; they must change it at next sign-in.`,
  deactivate: async (v) => `Admin ${(await setAdminStatus(v, 'inactive')).name} deactivated and signed out.`,
  activate: async (v) => `Admin ${(await setAdminStatus(v, 'active')).name} activated.`,
};

module.exports = { createAdmin, resetAdmin, setAdminStatus };

if (require.main === module) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { name: { type: 'string' }, mobile: { type: 'string' } } });
  const command = COMMANDS[positionals[0]];
  (command ? command(values) : Promise.reject(new Error(`Unknown command. Use one of: ${Object.keys(COMMANDS).join(', ')}`)))
    .then((message) => console.log(message))
    .catch((err) => {
      console.error(`Failed: ${err.message}`);
      process.exitCode = 1;
    })
    .finally(() => require('../src/models').sequelize.close());
}
