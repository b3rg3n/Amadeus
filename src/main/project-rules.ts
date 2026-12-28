import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { estimateTokens, type ProjectRulesInfo } from '../shared/skills';
import { invalidText, projectPathParts } from './project-tools';

const MAX_BYTES = 32 * 1024;
const MAX_CHARS = 24_000;
const ignored = /^(?:dist|out|bin|obj|build|coverage|target|vendor|\.next|\.gradle|\.venv|__pycache__)$/i;

async function readRule(directory: string) {
  for (const fileName of ['AGENTS.md', 'CLAUDE.md'] as const) {
    const path = join(directory, fileName);
    try {
      const stat = await lstat(path);
      if (!stat.isFile() || relative(directory, await realpath(path)) !== fileName) continue;
      const handle = await open(path, 'r');
      try {
        const opened = await handle.stat();
        if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink > 1) continue;
        const data = Buffer.alloc(Math.min(stat.size, MAX_BYTES));
        const { bytesRead } = await handle.read(data);
        const text = data.toString('utf8', 0, bytesRead).trim();
        if (!text || invalidText(text)) continue;
        const content = text.slice(0, MAX_CHARS);
        const truncated = stat.size > bytesRead || text.length > MAX_CHARS;
        return { fileName, content, truncated };
      } finally {
        await handle.close();
      }
    } catch { continue; }
  }
}

type Rule = NonNullable<Awaited<ReturnType<typeof readRule>>>;

function block(path: string, rule: Rule) {
  const note = rule.truncated ? '\n[Правила обрезаны по лимиту]' : '';
  return `<project_rules file=${JSON.stringify(path)}>\n${rule.content}${note}\n</project_rules>`;
}

async function safeDirectory(root: string, path: string) {
  const dir = join(root, path);
  try {
    if (!(await lstat(dir)).isDirectory()) return;
    const real = await realpath(dir);
    if (relative(dir, real) !== '' || relative(root, real).split(sep).includes('..')) return;
    return real;
  } catch { return; }
}

// The index is only a hint. Resolve ancestors independently even beyond the scan budget.
async function discover(root: string, info: ProjectRulesInfo) {
  const queue = [''];
  let remaining = 512;
  for (const path of queue) {
    const directory = path ? await safeDirectory(root, path) : root;
    if (!directory) continue;
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => {
      info.partial = true;
      return [];
    });
    if (path && entries.some(entry => /^(agents|claude)\.md$/i.test(entry.name))) {
      const rule = await readRule(directory);
      if (rule) info.nested.push(`${path}/${rule.fileName}`);
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || ignored.test(entry.name)) continue;
      const child = path ? `${path}/${entry.name}` : entry.name;
      try { projectPathParts(child); } catch { continue; }
      if (remaining <= 0 || child.length > 1024) {
        info.partial = true;
        continue;
      }
      remaining--;
      queue.push(child);
    }
  }
  info.nested.sort();
}

export async function readProjectRules(projectPath: string | null | undefined, enabled: boolean) {
  const info: ProjectRulesInfo = { hasProject: Boolean(projectPath), enabled, fileName: null,
    tokenEstimate: 0, truncated: false, nested: [], partial: false };
  const root = projectPath ? await realpath(projectPath).catch(() => undefined) : undefined;
  if (!root) return { info, prompt: '', root };
  const rule = await readRule(root);
  if (rule) {
    info.fileName = rule.fileName;
    info.tokenEstimate = estimateTokens(rule.content);
    info.truncated = rule.truncated;
  }
  await discover(root, info);
  const blocks = rule ? [block(rule.fileName, rule)] : [];
  if (info.nested.length || info.partial) {
    const index = [];
    let size = 0;
    for (const path of info.nested) {
      size += path.length + 3;
      if (size > 4000) break;
      index.push(path);
    }
    blocks.push('Локальные правила относятся только к папке файла правил и её поддереву. Ближайшие уточняют общие, но не отменяют системные ограничения. Перед работой через терминал сначала вызови list_files для целевой папки, чтобы получить правила. Индекс может быть неполным: ' + JSON.stringify(index));
  }
  return { info, root, prompt: enabled ? blocks.join('\n\n') : '' };
}

export type RulesSource = { root: string; prompt: string };

export class LocalRules {
  private readonly pending = new Map<string, string>();
  private readonly active = new Map<string, string>();

  constructor(private readonly root: string) {}

  // Publish only between model rounds: parallel calls cannot bypass the first-edit guard.
  publish() {
    for (const [path, text] of this.pending) this.active.set(path, text);
    this.pending.clear();
    return [...this.active.values()].join('\n\n');
  }

  async load(paths: string[]) {
    const found = new Set<string>();
    for (const path of paths) {
      let scope = '';
      for (const part of projectPathParts(path)) {
        if (ignored.test(part)) break;
        scope = scope ? `${scope}/${part}` : part;
        if (this.active.has(scope)) continue;
        const directory = await safeDirectory(this.root, scope);
        if (!directory) break;
        const rule = await readRule(directory);
        if (!rule) continue;
        const file = `${scope}/${rule.fileName}`;
        this.pending.set(scope, block(file, rule));
        found.add(file);
      }
    }
    return [...found];
  }
}
