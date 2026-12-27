import { lstatSync } from 'node:fs';
import { readdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { git } from './commit';

const skip = new Set(['.git','node_modules','dist','out','vendor','.venv']);
const marker = (s?: import('node:fs').Stats) => s?.isDirectory() || s?.isFile();

// Only the workspace itself or an immediate directory, never a path supplied by the renderer.
export function repositoryPath(root: string, name: unknown) {
  if (name === '.') return root;
  if (typeof name === 'string' && name && name !== '..' && !skip.has(name) && !/[\\/:\0]/.test(name)) {
    const cwd = join(root, name);
    if (lstatSync(cwd, {throwIfNoEntry:false})?.isDirectory() &&
        marker(lstatSync(join(cwd,'.git'), {throwIfNoEntry:false}))) return cwd;
  }
  throw Error('Репозиторий недоступен. Обновите список.');
}

export async function repositories(root: string) {
  const entries = await readdir(root, {withFileTypes:true});
  const names = entries.filter(e => e.isDirectory() && !skip.has(e.name)).map(e => e.name).sort();
  const found = await Promise.all(names.map(async name =>
    marker(await lstat(join(root,name,'.git')).catch(() => undefined))));
  const result = names.filter((_, i) => found[i]);
  if (entries.some(e => e.name === '.git') || await git(root,['rev-parse','--is-inside-work-tree']).then(s => s.trim() === 'true', () => false)) result.unshift('.');
  return result;
}
