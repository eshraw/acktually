import { spawn } from 'node:child_process';

/** Run a program without a shell. Resolves with stdout, stderr and exit code. */
export function run(cmd, args, { cwd, input, timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeout);
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.stdin.on('error', () => {}); // The program may exit before reading its input.
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e.code === 'ENOENT' ? Object.assign(new Error(`"${cmd}" was not found. Is it installed and on your PATH?`), { code: e.code }) : e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(new Error(`${cmd} took longer than ${Math.round(timeout / 1000)} seconds and was stopped.`));
      resolve({ code, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() });
    });
    child.stdin.end(input ?? '');
  });
}

/** Like run, but a non-zero exit is an error. Resolves with stdout. */
export async function must(cmd, args, { label = `${cmd} ${args[0]}`, ...options } = {}) {
  const r = await run(cmd, args, options);
  if (r.code !== 0) throw new Error(`${label} failed: ${(r.stderr || r.stdout).trim().slice(-600)}`);
  return r.stdout;
}
