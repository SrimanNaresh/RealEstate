// Runs PromoterDesk on this PC (API + website) and keeps both running: whichever stops is started again.
// Start it with start-app.cmd; close its window to stop the app.
import { exec, spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const URL = 'http://localhost:5173';
const CHECK_MS = 5000;
const services = [
  { name: 'api', port: 5210, cwd: path.join(root, 'backend'), args: ['scripts/dev.mjs'] },
  { name: 'web', port: 5173, cwd: path.join(root, 'frontend'), args: ['node_modules/vite/bin/vite.js', '--strictPort'] },
];

const log = msg => console.log(`[${new Date().toLocaleTimeString()}] ${msg}`);
const portOpen = port => new Promise(resolve => {
  const s = net.connect({ host: 'localhost', port });
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => resolve(false));
});

/** Start a service unless we already run it or something is already answering on its port (another copy of the app). */
async function ensure(s) {
  if (s.child || await portOpen(s.port)) return;
  log(`Starting ${s.name}`);
  s.child = spawn(process.execPath, s.args, { cwd: s.cwd, stdio: 'inherit' });
  s.child.on('error', e => { log(`${s.name} could not start: ${e.message}`); s.child = null; });
  s.child.on('exit', code => { log(`${s.name} stopped (exit ${code}); it will be started again`); s.child = null; });
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { services.forEach(s => s.child?.kill()); process.exit(); });

const alreadyRunning = (await Promise.all(services.map(s => portOpen(s.port)))).every(Boolean);
if (!alreadyRunning) {
  log('PromoterDesk is starting. Keep this window open (minimised is fine); closing it stops the app.');
  await Promise.all(services.map(ensure));
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && !(await portOpen(5173))) await new Promise(r => setTimeout(r, 300));
}
if (!process.argv.includes('--no-browser')) exec(`start "" "${URL}"`);
if (alreadyRunning) { log(`PromoterDesk is already running at ${URL}`); process.exit(); }
log(`PromoterDesk is at ${URL}`);
for (;;) {
  await new Promise(r => setTimeout(r, CHECK_MS));
  await Promise.all(services.map(ensure));
}
