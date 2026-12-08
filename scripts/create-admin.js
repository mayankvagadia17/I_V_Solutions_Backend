// Creates an admin. There is no API for this on purpose: only someone with server access can add an admin.
// Usage: npm run admin:create -- --name "Suresh Mehta" --mobile 9876543210
// Asks for a temporary password (hidden, never in shell history); it must be changed at first sign-in.
// Without a terminal (CI, pipes) the password is read from the first line of stdin.
const readline = require('readline');
const { parseArgs } = require('util');
const Joi = require('joi');
const bcrypt = require('bcrypt');
const { UniqueConstraintError } = require('sequelize');

const schema = () => {
  const { name, mobile, password } = require('../src/validators/common');
  return Joi.object({ name: name.required(), mobile: mobile.required(), password: password.required() });
};

async function createAdmin(input) {
  const { value, error } = schema().validate(input, { abortEarly: false });
  if (error) throw new Error(error.details.map((d) => d.message).join('; '));

  const env = require('../src/config/env');
  const { sequelize, User } = require('../src/models');
  const audit = require('../src/services/audit');
  const { toPublicUser } = require('../src/services/users/serialize');

  const passwordHash = await bcrypt.hash(value.password, env.BCRYPT_COST);
  try {
    return await sequelize.transaction(async (transaction) => {
      const user = await User.create({ role: 'admin', name: value.name, mobile: value.mobile, passwordHash, mustChangePassword: true }, { transaction });
      const after = toPublicUser(user);
      await audit.record({ actor: audit.SYSTEM, action: 'admin.created', entityType: 'user', entityId: user.id, after }, transaction);
      return after;
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw new Error('This mobile number is already registered', { cause: err });
    throw err;
  }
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

module.exports = { createAdmin };

if (require.main === module) {
  (async () => {
    const { values } = parseArgs({ options: { name: { type: 'string' }, mobile: { type: 'string' } } });
    const admin = await createAdmin({ ...values, password: await readPassword() });
    console.log(`Admin created: ${admin.name} (${admin.mobile}). They must change the password at first sign-in.`);
  })()
    .catch((err) => {
      console.error(`Could not create the admin: ${err.message}`);
      process.exitCode = 1;
    })
    .finally(() => require('../src/models').sequelize.close());
}
