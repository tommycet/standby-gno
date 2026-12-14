import { spawn } from 'node:child_process';
import { ROOT } from './native.mjs';

const processes = [
  spawn(process.execPath, ['server/index.ts'], { cwd: ROOT, stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1'], { cwd: ROOT, stdio: 'inherit' }),
];
function stop() { for (const child of processes) child.kill('SIGTERM'); }
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of processes) child.on('exit', code => { stop(); process.exitCode = code ?? 0; });
