// Development runner, used instead of `node --watch`.
// On Windows `node --watch` also restarts when a file is merely read (last-access time changes), so antivirus,
// search or an editor could take the API down mid-request. It also stays down after a crash.
// This restarts only when a file's modified time or size changes, and brings the API back after a crash.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = process.argv[2] || 'src/server.js';
const srcDir = path.join(root, 'src');
const envFile = path.join(root, '.env');
const CRASH_DELAY_MS = 2000;
// The API exits with this runner, so a killed runner never leaves an old API holding the port.
const exitWithParent = 'data:text/javascript,process.on("disconnect",()=>process.exit())';

const log = msg => console.log(`[dev] ${msg}`);

function snapshot() {
  const files = fs.readdirSync(srcDir, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile()).map(f => path.join(f.parentPath, f.name));
  return [envFile, ...files].map(f => {
    const s = fs.statSync(f, { throwIfNoEntry: false });
    return s ? `${f}|${s.mtimeMs}|${s.size}` : `${f}|missing`;
  }).sort().join('\n');
}

let child = null;
let restarting = false;
let crashTimer;

function start() {
  clearTimeout(crashTimer);
  restarting = false;
  child = spawn(process.execPath, ['--import', exitWithParent, entry], { cwd: root, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
  child.on('exit', code => {
    child = null;
    if (restarting) return start();
    log(`API stopped (exit ${code}); starting again in ${CRASH_DELAY_MS / 1000}s`);
    crashTimer = setTimeout(start, CRASH_DELAY_MS);
  });
}

let last = snapshot();
let debounce;
function check() {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    let now;
    try { now = snapshot(); } catch { return check(); } // a file vanished mid-scan (editor save); look again
    if (now === last) return;
    last = now;
    log('Source changed; restarting API');
    if (child) { restarting = true; child.kill(); } else start();
  }, 200);
}

fs.watch(srcDir, { recursive: true }, check);
fs.watchFile(envFile, { interval: 2000 }, check);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { child?.kill(); process.exit(); });
start();
