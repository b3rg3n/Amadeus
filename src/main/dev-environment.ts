import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, readFile, stat, writeFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join, win32 } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout, clearTimeout } from 'node:timers';

const commands = ['git', 'node', 'npm', 'pnpm', 'yarn', 'python', 'python3', 'py', 'pip', 'dotnet', 'java', 'javac', 'go', 'rustc', 'cargo', 'gcc', 'g++', 'clang', 'clang++', 'cmake', 'ninja', 'make', 'cl', 'msbuild', 'docker'];
const lifetime = 60 * 60 * 1000;
const windows = process.platform === 'win32';

async function executable(path: string) {
  try {
    await access(path, constants.X_OK);
    return (await stat(path)).isFile();
  } catch { return false; }
}

// Never run binaries discovered in PATH or look in the project working directory.
export async function pathTools(path: string) {
  const dirs = [...new Set(path.split(delimiter).map(s => s.replace(/^"|"$/g, '')).filter(dir =>
    isAbsolute(dir) && (!windows || (/^[a-z]:[\\/]/i.test(dir) && !/\\WindowsApps[\\/]*$/i.test(dir)))
  ))];
  const extensions = windows ? ['.exe', '.cmd', '.bat'] : [''];
  const found = await Promise.all(commands.map(async name => {
    for (const dir of dirs) {
      for (const ext of extensions) {
        if (await executable(join(dir, name + ext))) return name;
      }
    }
  }));
  return found.filter((name): name is string => !!name);
}

// Only expose standard VS locations as a relative suffix, never arbitrary installation paths.
function standardVS(value: unknown): value is string {
  return typeof value === 'string' && /^(?:20\d\d|\d\d)\\(?:Community|Professional|Enterprise|BuildTools|Preview)$/.test(value);
}

async function findMSVC() {
  if (!windows) return;
  const installer = process.env['ProgramFiles(x86)'];
  if (!installer || !isAbsolute(installer)) return;
  const vswhere = join(installer, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  try {
    const { stdout } = await promisify(execFile)(vswhere, ['-latest', '-products', '*', '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath', '-utf8'],
      { windowsHide: true, timeout: 1800, cwd: win32.dirname(vswhere) });
    const root = stdout.trim();
    if (!isAbsolute(root) || !await executable(join(root, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat'))) return;
    const suffix = win32.relative(join(process.env.ProgramFiles || '', 'Microsoft Visual Studio'), root);
    return standardVS(suffix) ? suffix : 'custom';
  } catch { return; }
}

async function scan() {
  const [tools, vs] = await Promise.all([pathTools(process.env.PATH || ''), findMSVC()]);
  return { at: Date.now(), platform: process.platform, arch: process.arch, tools, vs };
}

type Snapshot = Awaited<ReturnType<typeof scan>>;
export function environmentPrompt(data: Snapshot, shell: string) {
  const tools = commands.filter(name => data.tools.includes(name));
  const lines = [`Среда: ${shell}, ${process.arch}. Команды в PATH (кэш, список неполный): ${tools.join(', ') || 'не обнаружены'}.`];
  if (windows && (data.vs === 'custom' || standardVS(data.vs))) {
    const setup = standardVS(data.vs)
      ? `%ProgramFiles%\\Microsoft Visual Studio\\${data.vs}\\VC\\Auxiliary\\Build\\vcvars64.bat`
      : 'VC\\Auxiliary\\Build\\vcvars64.bat от installationPath (vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)';
    lines.push(`MSVC x64 установлен. Для C++ используй cl.exe после вызова ${setup} в том же процессе cmd.exe (call ... && cl ...).`);
  }
  return lines.join('\n');
}

export function devEnvironment(root: string, detect = scan) {
  const file = join(root, 'dev-environment-v1.json');
  let pending: Promise<Snapshot> | undefined;
  async function load() {
    try {
      const cached = JSON.parse(await readFile(file, 'utf8'));
      const age = Date.now() - cached.at;
      if (cached.platform === process.platform && cached.arch === process.arch && Array.isArray(cached.tools)
          && age >= 0 && age < lifetime) return cached as Snapshot;
    } catch { /* Missing or broken cache: rescan. */ }
    const result = await detect();
    await writeFile(file, JSON.stringify(result), { mode: 0o600 }).catch(() => {});
    return result;
  }
  return async (shell: string) => {
    pending ??= load().finally(() => { pending = undefined; });
    // Slow network mounts must not block the agent. The scan can finish in the background.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([pending.then(data => environmentPrompt(data, shell)),
        new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 2200); })]);
    } catch { return undefined; }
    finally { clearTimeout(timer); }
  };
}
