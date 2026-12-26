import { spawn } from 'node:child_process';

export function runUnixTerminal(command: string, cwd: string, signal: AbortSignal) {
  signal.throwIfAborted();
  // Finder doesn't normally inherit the user's interactive Homebrew PATH.
  const path = [...new Set([...(process.env.PATH ?? '').split(':').filter(p => p.startsWith('/')),
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':');
  return new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve, reject) => {
    const linux = process.platform === 'linux';
    const child = spawn(linux ? '/bin/bash' : '/bin/zsh', linux ? ['--noprofile', '--norc', '-c', command] : ['-f', '-c', command], {
      cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PATH: path },
    });
    let done = false;
    const abort = () => stop(signal.reason);
    const timer = setTimeout(() => stop(new Error('Command timed out')), 120_000);
    function cleanup() {
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
    function stop(error: unknown) {
      if (done) return;
      cleanup();
      // detached creates a separate process group for the shell and its pipelines.
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already exited */ }
      }
      child.stdout.destroy();
      child.stderr.destroy();
      reject(error);
    }
    function collect(stream: typeof child.stdout) {
      const chunks: Buffer[] = [];
      let size = 0;
      stream.on('error', stop);
      stream.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 64 * 1024) return stop(new Error('Command output too large'));
        chunks.push(chunk);
      });
      return () => Buffer.concat(chunks).toString('utf8');
    }
    const stdout = collect(child.stdout);
    const stderr = collect(child.stderr);
    child.once('error', stop);
    child.once('close', code => {
      if (done) return;
      cleanup();
      if (code === null) return reject(new Error('Command terminated'));
      resolve({ exitCode: code, stdout: stdout(), stderr: stderr() });
    });
    signal.addEventListener('abort', abort, { once: true });
  });
}
