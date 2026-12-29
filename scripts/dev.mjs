import { spawn } from 'node:child_process';

const demo = process.argv.includes('--demo');
const apiPort = demo ? '4173' : (process.env.PORT || '3000');
const children = [];

function run(command, args, extraEnv = {}) {
  const child = spawn(command, args, {
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
  children.push(child);
  child.on('exit', (code) => {
    for (const other of children) {
      if (other !== child && !other.killed) other.kill();
    }
    process.exit(code ?? 0);
  });
}

run(process.execPath, ['--env-file-if-exists=.env', 'server/index.js', ...(demo ? ['--demo'] : ['--dev'])]);
run(process.execPath, ['./node_modules/vite/bin/vite.js'], {
  VITE_API_PROXY: `http://127.0.0.1:${apiPort}`,
});
