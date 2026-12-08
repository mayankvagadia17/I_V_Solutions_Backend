// Starts the real server process: graceful shutdown and the last-resort crash handlers.
const { spawn } = require('child_process');
const net = require('net');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// Runs src/server.js (with extra node flags) and resolves once it listens.
async function startServer(nodeArgs = []) {
  const port = await freePort();
  const child = spawn(process.execPath, [...nodeArgs, 'src/server.js'], {
    cwd: ROOT,
    // production logging (the test env is silent); a valid production config
    env: { ...process.env, NODE_ENV: 'production', BCRYPT_COST: '12', PORT: String(port), JOBS_ENABLED: 'false', FIREBASE_SERVICE_ACCOUNT_PATH: '' },
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  await new Promise((resolve, reject) => {
    const timer = setInterval(() => out.includes('API listening') && (clearInterval(timer), resolve()), 50);
    exited.then(() => (clearInterval(timer), reject(new Error(`server exited early:\n${out}`))));
  });
  return { child, port, exited, log: () => out };
}

it('serves, then on SIGTERM stops cleanly with exit code 0', async () => {
  const { child, port, exited, log } = await startServer();
  const res = await fetch(`http://127.0.0.1:${port}/api/v1/ready`);
  expect(res.status).toBe(200);

  child.kill('SIGTERM');
  expect(await exited).toBe(0);
  expect(log()).toContain('Shutdown complete');
}, 20_000);

it('logs an unhandled rejection and exits with code 1', async () => {
  const crash = path.join(__dirname, 'helpers', 'rejectSoon.js');
  const { exited, log } = await startServer(['--require', crash]);
  expect(await exited).toBe(1);
  expect(log()).toContain('Unhandled promise rejection');
  expect(log()).toContain('Shutdown complete');
}, 20_000);
