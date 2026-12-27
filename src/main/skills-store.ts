import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, opendir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import {
  analyzeSkillSecurity,
  catalogFileSchema,
  confirmImportInputSchema,
  customSkillInputSchema,
  estimateTokens,
  formatSkillMarkdown,
  parseSkillMarkdown,
  parseSlashSkillPrefix,
  skillIdSchema,
  slugifySkillId,
  type CatalogEntry,
  type ConfirmImportInput,
  type CustomSkillInput,
  type ImportPreviewResult,
  type ProjectRulesInfo,
  type SkillDetail,
  type SkillSummary,
  type SkillsSnapshot,
} from '../shared/skills';

const MAX_SKILL_BYTES = 256 * 1024;
const MAX_RULES_BYTES = 32 * 1024;
const MAX_RULES_PROMPT_CHARS = 24_000;
const MAX_PROJECT_SKILLS = 50;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 15_000;
const ALLOWED_IMPORT_HOSTS = new Set(['github.com', 'raw.githubusercontent.com']);
const PROJECT_SKILL_DIRS = ['.amadeus/skills', '.agents/skills', '.claude/skills'] as const;
const REF_PATTERN = /^references\/[a-zA-Z0-9._-]+\.md$/;

const installedRecordSchema = z.object({
  id: skillIdSchema,
  title: z.string().min(1).max(120),
  description: z.string().max(1200),
  summaryRu: z.string().max(400).optional(),
  vendor: z.enum(['anthropic', 'gemini', 'openai', 'custom']),
  category: z.enum(['design', 'development', 'research', 'writing', 'creative', 'custom']),
  tags: z.array(z.string()).max(12),
  license: z.string().max(120),
  source: z.enum(['catalog', 'github', 'local', 'custom']),
  repoUrl: z.string().optional(),
  sourcePath: z.string().optional(),
  references: z.array(z.string()).default([]),
  enabled: z.boolean(),
});
type InstalledRecord = z.infer<typeof installedRecordSchema>;

const stateSchema = z.object({
  version: z.literal(1).default(1),
  installed: z.record(z.string(), installedRecordSchema).default({}),
  projectOverrides: z.record(z.string(), z.boolean()).default({}),
});
type SkillsState = z.infer<typeof stateSchema>;

interface ProjectSkillEntry {
  id: string;
  dir: string;
  skillFile: string;
  raw: string;
  references: string[];
  summary: SkillSummary;
}

function isInsideRoot(rootReal: string, targetReal: string): boolean {
  const rel = relative(rootReal, targetReal);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..'));
}

function isAsarPath(targetPath: string): boolean {
  return targetPath.split(/[\\/]/).some((segment) => segment.toLowerCase().endsWith('.asar'));
}

async function resolveCatalogPath(targetPath: string): Promise<string> {
  if (isAsarPath(targetPath)) {
    return resolve(targetPath);
  }
  return realpath(targetPath);
}

async function readUtf8Bounded(filePath: string, maxBytes: number): Promise<string> {
  const info = await stat(filePath);
  if (!info.isFile()) throw new Error('Файл недоступен');
  if (info.size > maxBytes) throw new Error(`Файл превышает лимит ${Math.round(maxBytes / 1024)} КиБ`);
  return readFile(filePath, 'utf8');
}

async function listReferences(skillDirReal: string): Promise<string[]> {
  const refsDir = join(skillDirReal, 'references');
  let dir;
  try {
    const realRefs = await realpath(refsDir);
    if (!isInsideRoot(skillDirReal, realRefs)) return [];
    dir = await opendir(realRefs);
  } catch {
    return [];
  }
  const refs: string[] = [];
  try {
    for await (const entry of dir) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const rel = `references/${entry.name}`;
      if (!REF_PATTERN.test(rel)) continue;
      refs.push(rel);
      if (refs.length >= 20) break;
    }
  } catch {
    return refs.sort();
  }
  return refs.sort();
}

function normalizeGithubUrl(rawUrl: string): { fetchUrl: string; repoUrl?: string; sourcePath?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Укажите корректный HTTPS-адрес GitHub.');
  }
  if (parsed.protocol !== 'https:' || !ALLOWED_IMPORT_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('Разрешены только HTTPS-ссылки github.com и raw.githubusercontent.com.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Ссылки с учётными данными запрещены.');
  }
  parsed.hash = '';
  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);

  if (host === 'raw.githubusercontent.com') {
    if (segments.length < 4) throw new Error('Некорректный адрес raw.githubusercontent.com.');
    const [owner, repo, , ...rest] = segments;
    const sourcePath = rest.join('/');
    if (!sourcePath.toLowerCase().endsWith('.md')) {
      throw new Error('Ссылка должна указывать на Markdown-файл скилла (.md).');
    }
    return {
      fetchUrl: parsed.href,
      repoUrl: `https://github.com/${owner}/${repo}`,
      sourcePath,
    };
  }

  // github.com
  if (segments.length < 2) throw new Error('Некорректный адрес репозитория GitHub.');
  const [owner, repo, kind, ref, ...rest] = segments;
  if (kind === 'blob' && ref && rest.length >= 1) {
    const sourcePath = rest.join('/');
    if (!sourcePath.toLowerCase().endsWith('.md')) {
      throw new Error('Ссылка должна указывать на файл SKILL.md или другой .md файл.');
    }
    return {
      fetchUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${sourcePath}`,
      repoUrl: `https://github.com/${owner}/${repo}`,
      sourcePath,
    };
  }
  if (kind === 'tree' && ref) {
    const dirPath = rest.join('/');
    const sourcePath = dirPath ? `${dirPath}/SKILL.md` : 'SKILL.md';
    return {
      fetchUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${sourcePath}`,
      repoUrl: `https://github.com/${owner}/${repo}`,
      sourcePath,
    };
  }
  throw new Error('Укажите ссылку github.com/.../blob/.../SKILL.md, .../tree/.../skill или raw.githubusercontent.com.');
}

async function readResponseBounded(response: Response, maxBytes: number): Promise<string> {
  const lengthHeader = response.headers.get('content-length');
  if (lengthHeader && Number(lengthHeader) > maxBytes) {
    throw new Error(`Файл превышает лимит ${Math.round(maxBytes / 1024)} КиБ.`);
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`Файл превышает лимит ${Math.round(maxBytes / 1024)} КиБ.`);
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`Файл превышает лимит ${Math.round(maxBytes / 1024)} КиБ.`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

export type SkillsReader = (skillId: string, reference?: string) => Promise<Record<string, unknown>>;

export interface SkillsRuntimeContext {
  systemBlock: string;
  enabledSkillIds: string[];
  reader?: SkillsReader;
}

export class SkillsStore {
  private readonly rootDir: string;
  private readonly statePath: string;
  private readonly installedDir: string;
  private pending = Promise.resolve();
  private catalogCache?: CatalogEntry[];

  constructor(
    userDataDir: string,
    private readonly catalogDir: string,
    private readonly fetchRequest: typeof globalThis.fetch = globalThis.fetch,
  ) {
    this.rootDir = join(userDataDir, 'skills');
    this.statePath = join(this.rootDir, 'state.json');
    this.installedDir = join(this.rootDir, 'installed');
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  private async loadCatalog(): Promise<CatalogEntry[]> {
    if (this.catalogCache) return this.catalogCache;
    const filePath = join(this.catalogDir, 'catalog.json');
    if (!existsSync(filePath)) {
      this.catalogCache = [];
      return this.catalogCache;
    }
    const raw = await readFile(filePath, 'utf8');
    const parsed = catalogFileSchema.parse(JSON.parse(raw));
    this.catalogCache = parsed.skills;
    return this.catalogCache;
  }

  private async readState(): Promise<SkillsState> {
    let content: string;
    try {
      content = await readFile(this.statePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return stateSchema.parse({});
      }
      throw error;
    }
    let data: unknown;
    try {
      data = JSON.parse(content);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    const parsed = stateSchema.safeParse(data);
    if (parsed.success) return parsed.data;
    await rename(this.statePath, `${this.statePath}.corrupt-${randomUUID()}.bak`);
    return stateSchema.parse({});
  }

  private async writeState(state: SkillsState): Promise<void> {
    await mkdir(this.rootDir, { recursive: true });
    const tmp = `${this.statePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
      await rename(tmp, this.statePath);
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
  }

  private async readProjectRules(projectPath: string | null | undefined, enabled: boolean): Promise<{ info: ProjectRulesInfo; content: string }> {
    if (!projectPath) {
      return {
        info: { hasProject: false, enabled, fileName: null, tokenEstimate: 0, truncated: false },
        content: '',
      };
    }
    let rootReal: string;
    try {
      rootReal = await realpath(projectPath);
    } catch {
      return {
        info: { hasProject: true, enabled, fileName: null, tokenEstimate: 0, truncated: false },
        content: '',
      };
    }
    for (const fileName of ['AGENTS.md', 'CLAUDE.md'] as const) {
      const candidate = join(rootReal, fileName);
      try {
        const realFile = await realpath(candidate);
        if (!isInsideRoot(rootReal, realFile)) continue;
        const info = await stat(realFile);
        if (!info.isFile()) continue;
        const bytes = Math.min(info.size, MAX_RULES_BYTES);
        const raw = await readFile(realFile, 'utf8');
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const truncated = info.size > MAX_RULES_BYTES || trimmed.length > MAX_RULES_PROMPT_CHARS;
        const content = trimmed.length > MAX_RULES_PROMPT_CHARS ? trimmed.slice(0, MAX_RULES_PROMPT_CHARS) : trimmed;
        return {
          info: {
            hasProject: true,
            enabled,
            fileName,
            tokenEstimate: estimateTokens(content),
            truncated: truncated || bytes < info.size,
          },
          content,
        };
      } catch {
        continue;
      }
    }
    return {
      info: { hasProject: true, enabled, fileName: null, tokenEstimate: 0, truncated: false },
      content: '',
    };
  }

  private async scanProjectSkills(
    projectPath: string | null | undefined,
    state: SkillsState,
    takenIds: Set<string>,
  ): Promise<ProjectSkillEntry[]> {
    if (!projectPath) return [];
    let rootReal: string;
    try {
      rootReal = await realpath(projectPath);
    } catch {
      return [];
    }
    const found: ProjectSkillEntry[] = [];
    const seenIds = new Set<string>();
    for (const relBase of PROJECT_SKILL_DIRS) {
      const basePath = join(rootReal, relBase);
      let realBase: string;
      let dir;
      try {
        realBase = await realpath(basePath);
        if (!isInsideRoot(rootReal, realBase)) continue;
        dir = await opendir(realBase);
      } catch {
        continue;
      }
      try {
        for await (const entry of dir) {
          if (found.length >= MAX_PROJECT_SKILLS) break;
          if (!entry.isDirectory()) continue;
          const id = slugifySkillId(entry.name);
          if (!skillIdSchema.safeParse(id).success || seenIds.has(id) || takenIds.has(id)) continue;
          const skillDirCandidate = join(realBase, entry.name);
          const skillFileCandidate = join(skillDirCandidate, 'SKILL.md');
          try {
            const skillDirReal = await realpath(skillDirCandidate);
            const skillFileReal = await realpath(skillFileCandidate);
            if (!isInsideRoot(rootReal, skillDirReal) || !isInsideRoot(skillDirReal, skillFileReal)) continue;
            const raw = await readUtf8Bounded(skillFileReal, MAX_SKILL_BYTES);
            const parsed = parseSkillMarkdown(raw);
            const references = await listReferences(skillDirReal);
            const title = parsed.name || entry.name;
            const description = parsed.description || 'Локальный скилл проекта.';
            const override = state.projectOverrides[id];
            seenIds.add(id);
            found.push({
              id,
              dir: skillDirReal,
              skillFile: skillFileReal,
              raw,
              references,
              summary: {
                id,
                name: parsed.name || id,
                title,
                description: description.slice(0, 1200),
                vendor: 'project',
                category: 'custom',
                tags: ['project'],
                license: (parsed.license || 'Проект').slice(0, 120),
                source: 'project',
                sourcePath: `${relBase}/${entry.name}/SKILL.md`,
                references,
                tokenEstimate: estimateTokens(raw),
                installed: true,
                enabled: override ?? true,
                readOnly: true,
              },
            });
          } catch {
            continue;
          }
        }
      } catch {
        continue;
      }
    }
    return found.sort((a, b) => a.id.localeCompare(b.id));
  }

  private async buildSnapshot(projectPath?: string | null, projectRulesEnabled = true): Promise<SkillsSnapshot> {
    const [catalog, state, rules] = await Promise.all([
      this.loadCatalog(),
      this.readState(),
      this.readProjectRules(projectPath, projectRulesEnabled),
    ]);
    const catalogById = new Map(catalog.map((entry) => [entry.id, entry]));
    const skills: SkillSummary[] = [];
    const takenIds = new Set<string>();

    // Installed skills first (catalog overrides or custom/imported)
    for (const entry of catalog) {
      takenIds.add(entry.id);
      const installed = state.installed[entry.id];
      const skillFile = installed
        ? join(this.installedDir, entry.id, 'SKILL.md')
        : join(this.catalogDir, entry.relativeDir, 'SKILL.md');
      let tokenEstimate = 0;
      try {
        const raw = await readUtf8Bounded(skillFile, MAX_SKILL_BYTES);
        tokenEstimate = estimateTokens(raw);
      } catch {
        tokenEstimate = estimateTokens(entry.description);
      }
      skills.push({
        id: entry.id,
        name: entry.name,
        title: entry.title,
        description: entry.description,
        summaryRu: entry.summaryRu,
        vendor: entry.vendor,
        category: entry.category,
        tags: entry.tags,
        license: entry.license,
        source: installed ? installed.source : 'catalog',
        repoUrl: entry.repoUrl,
        sourcePath: entry.sourcePath,
        references: installed ? installed.references : entry.references,
        tokenEstimate,
        installed: Boolean(installed),
        enabled: Boolean(installed?.enabled),
      });
    }

    for (const record of Object.values(state.installed)) {
      if (catalogById.has(record.id)) continue;
      takenIds.add(record.id);
      let tokenEstimate = 0;
      try {
        const raw = await readUtf8Bounded(join(this.installedDir, record.id, 'SKILL.md'), MAX_SKILL_BYTES);
        tokenEstimate = estimateTokens(raw);
      } catch {
        tokenEstimate = estimateTokens(record.description);
      }
      skills.push({
        id: record.id,
        name: record.id,
        title: record.title,
        description: record.description,
        summaryRu: record.summaryRu,
        vendor: record.vendor,
        category: record.category,
        tags: record.tags,
        license: record.license,
        source: record.source,
        repoUrl: record.repoUrl,
        sourcePath: record.sourcePath,
        references: record.references,
        tokenEstimate,
        installed: true,
        enabled: record.enabled,
      });
    }

    const projectSkills = await this.scanProjectSkills(projectPath, state, takenIds);
    for (const entry of projectSkills) {
      skills.push(entry.summary);
    }

    return { skills, projectRules: rules.info };
  }

  list(projectPath?: string | null, projectRulesEnabled = true): Promise<SkillsSnapshot> {
    return this.enqueue(() => this.buildSnapshot(projectPath, projectRulesEnabled));
  }

  read(rawId: string, projectPath?: string | null): Promise<SkillDetail> {
    return this.enqueue(async () => {
      const id = skillIdSchema.parse(rawId);
      const [catalog, state] = await Promise.all([this.loadCatalog(), this.readState()]);
      const installed = state.installed[id];
      if (installed) {
        const skillDirReal = await realpath(join(this.installedDir, id));
        const installedRootReal = await realpath(this.installedDir);
        if (!isInsideRoot(installedRootReal, skillDirReal)) throw new Error('Недопустимый путь скилла.');
        const raw = await readUtf8Bounded(join(skillDirReal, 'SKILL.md'), MAX_SKILL_BYTES);
        const parsed = parseSkillMarkdown(raw);
        const references = await listReferences(skillDirReal);
        return {
          id,
          name: parsed.name || id,
          title: installed.title,
          description: installed.description,
          summaryRu: installed.summaryRu,
          vendor: installed.vendor,
          category: installed.category,
          tags: installed.tags,
          license: installed.license,
          source: installed.source,
          repoUrl: installed.repoUrl,
          sourcePath: installed.sourcePath,
          references,
          tokenEstimate: estimateTokens(raw),
          installed: true,
          enabled: installed.enabled,
          raw,
          body: parsed.body,
          security: analyzeSkillSecurity(raw, references, installed.license),
        };
      }

      const catalogEntry = catalog.find((entry) => entry.id === id);
      if (catalogEntry) {
        const catalogRootReal = await resolveCatalogPath(this.catalogDir);
        const skillDirReal = await resolveCatalogPath(join(catalogRootReal, catalogEntry.relativeDir));
        if (!isInsideRoot(catalogRootReal, skillDirReal)) throw new Error('Недопустимый путь каталога.');
        const raw = await readUtf8Bounded(join(skillDirReal, 'SKILL.md'), MAX_SKILL_BYTES);
        const parsed = parseSkillMarkdown(raw);
        return {
          id: catalogEntry.id,
          name: catalogEntry.name,
          title: catalogEntry.title,
          description: catalogEntry.description,
          summaryRu: catalogEntry.summaryRu,
          vendor: catalogEntry.vendor,
          category: catalogEntry.category,
          tags: catalogEntry.tags,
          license: catalogEntry.license,
          source: 'catalog',
          repoUrl: catalogEntry.repoUrl,
          sourcePath: catalogEntry.sourcePath,
          references: catalogEntry.references,
          tokenEstimate: estimateTokens(raw),
          installed: false,
          enabled: false,
          raw,
          body: parsed.body,
          security: analyzeSkillSecurity(raw, catalogEntry.references, catalogEntry.license),
        };
      }

      const projectSkills = await this.scanProjectSkills(projectPath, state, new Set());
      const projectEntry = projectSkills.find((entry) => entry.id === id);
      if (projectEntry) {
        const parsed = parseSkillMarkdown(projectEntry.raw);
        return {
          ...projectEntry.summary,
          raw: projectEntry.raw,
          body: parsed.body,
          security: analyzeSkillSecurity(projectEntry.raw, projectEntry.references, projectEntry.summary.license),
        };
      }
      throw new Error('Скилл не найден.');
    });
  }

  private async readReferenceInternal(id: string, reference: string, projectPath?: string | null): Promise<{ path: string; text: string }> {
    if (!REF_PATTERN.test(reference)) {
      throw new Error('Недопустимый путь к справочному файлу.');
    }
    const state = await this.readState();
    let skillDirReal: string | null = null;
    if (state.installed[id]) {
      const rootReal = await realpath(this.installedDir);
      const candidate = await realpath(join(rootReal, id));
      if (isInsideRoot(rootReal, candidate)) skillDirReal = candidate;
    } else {
      const projectSkills = await this.scanProjectSkills(projectPath, state, new Set());
      skillDirReal = projectSkills.find((entry) => entry.id === id)?.dir ?? null;
    }
    if (!skillDirReal) throw new Error('Скилл не найден.');
    const targetReal = await realpath(join(skillDirReal, reference));
    if (!isInsideRoot(skillDirReal, targetReal)) {
      throw new Error('Выход за пределы каталога скилла запрещён.');
    }
    const text = await readUtf8Bounded(targetReal, MAX_SKILL_BYTES);
    return { path: reference, text };
  }

  readReference(rawId: string, reference: string, projectPath?: string | null): Promise<{ path: string; text: string }> {
    return this.enqueue(() => this.readReferenceInternal(skillIdSchema.parse(rawId), reference, projectPath));
  }

  installCatalog(rawId: string, projectPath?: string | null, projectRulesEnabled = true): Promise<SkillsSnapshot> {
    return this.enqueue(async () => {
      const id = skillIdSchema.parse(rawId);
      const catalog = await this.loadCatalog();
      const entry = catalog.find((item) => item.id === id);
      if (!entry) throw new Error('Скилл не найден в каталоге.');
      const state = await this.readState();
      const catalogRootReal = await resolveCatalogPath(this.catalogDir);
      const srcDirReal = await resolveCatalogPath(join(catalogRootReal, entry.relativeDir));
      if (!isInsideRoot(catalogRootReal, srcDirReal)) throw new Error('Недопустимый путь каталога.');

      const raw = await readUtf8Bounded(join(srcDirReal, 'SKILL.md'), MAX_SKILL_BYTES);
      const targetDir = join(this.installedDir, id);
      await rm(targetDir, { recursive: true, force: true });
      await mkdir(targetDir, { recursive: true });
      await writeFile(join(targetDir, 'SKILL.md'), raw, 'utf8');

      const copiedRefs: string[] = [];
      for (const ref of entry.references) {
        if (!REF_PATTERN.test(ref)) continue;
        const srcRef = await resolveCatalogPath(join(srcDirReal, ref));
        if (!isInsideRoot(srcDirReal, srcRef)) continue;
        const refContent = await readUtf8Bounded(srcRef, MAX_SKILL_BYTES);
        await mkdir(join(targetDir, 'references'), { recursive: true });
        await writeFile(join(targetDir, ref), refContent, 'utf8');
        copiedRefs.push(ref);
      }

      state.installed[id] = {
        id: entry.id,
        title: entry.title,
        description: entry.description,
        summaryRu: entry.summaryRu,
        vendor: entry.vendor,
        category: entry.category,
        tags: entry.tags,
        license: entry.license,
        source: 'catalog',
        repoUrl: entry.repoUrl,
        sourcePath: entry.sourcePath,
        references: copiedRefs,
        enabled: true,
      };
      await this.writeState(state);
      return this.buildSnapshot(projectPath, projectRulesEnabled);
    });
  }

  uninstall(rawId: string, projectPath?: string | null, projectRulesEnabled = true): Promise<SkillsSnapshot> {
    return this.enqueue(async () => {
      const id = skillIdSchema.parse(rawId);
      const state = await this.readState();
      if (!state.installed[id]) {
        return this.buildSnapshot(projectPath, projectRulesEnabled);
      }
      delete state.installed[id];
      const targetDir = join(this.installedDir, id);
      await rm(targetDir, { recursive: true, force: true });
      await this.writeState(state);
      return this.buildSnapshot(projectPath, projectRulesEnabled);
    });
  }

  setEnabled(rawId: string, enabled: boolean, projectPath?: string | null, projectRulesEnabled = true): Promise<SkillsSnapshot> {
    return this.enqueue(async () => {
      const id = skillIdSchema.parse(rawId);
      const state = await this.readState();
      if (state.installed[id]) {
        state.installed[id].enabled = enabled;
        await this.writeState(state);
        return this.buildSnapshot(projectPath, projectRulesEnabled);
      }
      const taken = new Set(Object.keys(state.installed));
      const catalog = await this.loadCatalog();
      for (const entry of catalog) taken.add(entry.id);
      const projectSkills = await this.scanProjectSkills(projectPath, state, taken);
      if (!projectSkills.some((entry) => entry.id === id)) {
        throw new Error('Скилл не установлен.');
      }
      state.projectOverrides[id] = enabled;
      await this.writeState(state);
      return this.buildSnapshot(projectPath, projectRulesEnabled);
    });
  }

  saveCustom(input: CustomSkillInput, projectPath?: string | null, projectRulesEnabled = true): Promise<SkillsSnapshot> {
    return this.enqueue(async () => {
      const valid = customSkillInputSchema.parse(input);
      const catalog = await this.loadCatalog();
      if (catalog.some((entry) => entry.id === valid.id)) {
        throw new Error('Этот ID занят скиллом из встроенного каталога.');
      }
      const state = await this.readState();
      const raw = formatSkillMarkdown({
        name: valid.id,
        description: valid.description,
        license: 'Пользовательский',
        body: valid.body,
      });
      if (Buffer.byteLength(raw, 'utf8') > MAX_SKILL_BYTES) {
        throw new Error('Размер скилла превышает 256 КиБ.');
      }
      const targetDir = join(this.installedDir, valid.id);
      await mkdir(targetDir, { recursive: true });
      await writeFile(join(targetDir, 'SKILL.md'), raw, 'utf8');
      state.installed[valid.id] = {
        id: valid.id,
        title: valid.title,
        description: valid.description,
        vendor: 'custom',
        category: 'custom',
        tags: ['custom'],
        license: 'Пользовательский',
        source: 'custom',
        references: [],
        enabled: state.installed[valid.id]?.enabled ?? true,
      };
      await this.writeState(state);
      return this.buildSnapshot(projectPath, projectRulesEnabled);
    });
  }

  async previewImportFile(filePath: string): Promise<ImportPreviewResult> {
    const raw = await readUtf8Bounded(filePath, MAX_SKILL_BYTES);
    const parsed = parseSkillMarkdown(raw);
    if (!parsed.body) throw new Error('Файл не содержит текста инструкций.');
    const suggestedId = slugifySkillId(parsed.name || 'imported-skill');
    const security = analyzeSkillSecurity(raw, [], 'Не указана');
    return {
      suggestedId,
      name: (parsed.name || suggestedId).slice(0, 120),
      description: (parsed.description || 'Импортированный скилл из локального файла.').slice(0, 1200),
      license: security.license.slice(0, 120),
      raw,
      body: parsed.body,
      source: 'local',
      security,
    };
  }

  async previewImportUrl(rawUrl: string): Promise<ImportPreviewResult> {
    let current = normalizeGithubUrl(rawUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      let response: Response | undefined;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        response = await this.fetchRequest(current.fetchUrl, {
          redirect: 'manual',
          signal: controller.signal,
          headers: { Accept: 'text/plain, text/markdown;q=0.9, */*;q=0.1' },
        });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location');
          if (!location) throw new Error('Некорректный редирект при загрузке скилла.');
          const nextUrl = new URL(location, current.fetchUrl).href;
          current = normalizeGithubUrl(nextUrl);
          continue;
        }
        break;
      }
      if (!response || !response.ok) {
        throw new Error(`Не удалось загрузить скилл (HTTP ${response?.status ?? 'error'}).`);
      }
      const raw = await readResponseBounded(response, MAX_SKILL_BYTES);
      const parsed = parseSkillMarkdown(raw);
      if (!parsed.body) throw new Error('Загруженный файл пуст.');
      const fallbackName = current.sourcePath?.split('/').slice(-2, -1)[0] || 'github-skill';
      const suggestedId = slugifySkillId(parsed.name || fallbackName);
      const security = analyzeSkillSecurity(raw, [], 'Не указана');
      return {
        suggestedId,
        name: (parsed.name || suggestedId).slice(0, 120),
        description: (parsed.description || 'Импортированный скилл с GitHub.').slice(0, 1200),
        license: security.license.slice(0, 120),
        raw,
        body: parsed.body,
        source: 'github',
        repoUrl: current.repoUrl,
        sourcePath: current.sourcePath,
        security,
      };
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        throw new Error('Превышено время ожидания загрузки скилла (15 с).');
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  confirmImport(input: ConfirmImportInput, projectPath?: string | null, projectRulesEnabled = true): Promise<SkillsSnapshot> {
    return this.enqueue(async () => {
      const valid = confirmImportInputSchema.parse(input);
      if (Buffer.byteLength(valid.raw, 'utf8') > MAX_SKILL_BYTES) {
        throw new Error('Размер скилла превышает 256 КиБ.');
      }
      const catalog = await this.loadCatalog();
      if (catalog.some((entry) => entry.id === valid.id)) {
        throw new Error('Этот ID занят скиллом из встроенного каталога.');
      }
      const parsed = parseSkillMarkdown(valid.raw);
      if (!parsed.body) throw new Error('Файл не содержит текста инструкций.');
      const security = analyzeSkillSecurity(valid.raw, [], 'Не указана');
      const targetDir = join(this.installedDir, valid.id);
      await rm(targetDir, { recursive: true, force: true });
      await mkdir(targetDir, { recursive: true });
      await writeFile(join(targetDir, 'SKILL.md'), valid.raw, 'utf8');

      const state = await this.readState();
      state.installed[valid.id] = {
        id: valid.id,
        title: (valid.title || parsed.name || valid.id).slice(0, 120),
        description: (parsed.description || 'Импортированный скилл.').slice(0, 1200),
        vendor: 'custom',
        category: 'custom',
        tags: [valid.source],
        license: security.license.slice(0, 120),
        source: valid.source,
        repoUrl: valid.repoUrl,
        sourcePath: valid.sourcePath,
        references: [],
        enabled: true,
      };
      await this.writeState(state);
      return this.buildSnapshot(projectPath, projectRulesEnabled);
    });
  }

  async buildRuntimeContext(options: {
    projectPath?: string | null;
    projectRulesEnabled: boolean;
    prompt: string;
    pinnedSkillIds?: string[];
    plainChat: boolean;
  }): Promise<SkillsRuntimeContext> {
    const [catalog, state, rules] = await Promise.all([
      this.loadCatalog(),
      this.readState(),
      this.readProjectRules(options.projectPath, options.projectRulesEnabled),
    ]);

    const taken = new Set(Object.keys(state.installed));
    for (const entry of catalog) taken.add(entry.id);
    const projectSkills = await this.scanProjectSkills(options.projectPath, state, taken);

    const enabledMap = new Map<string, { id: string; name: string; description: string; references: string[]; loadBody: () => Promise<string> }>();
    for (const record of Object.values(state.installed)) {
      if (!record.enabled) continue;
      enabledMap.set(record.id, {
        id: record.id,
        name: record.title,
        description: record.description,
        references: record.references,
        loadBody: async () => {
          const raw = await readUtf8Bounded(join(this.installedDir, record.id, 'SKILL.md'), MAX_SKILL_BYTES);
          return parseSkillMarkdown(raw).body || raw.trim();
        },
      });
    }
    for (const entry of projectSkills) {
      if (!entry.summary.enabled) continue;
      enabledMap.set(entry.id, {
        id: entry.id,
        name: entry.summary.title,
        description: entry.summary.description,
        references: entry.references,
        loadBody: async () => parseSkillMarkdown(entry.raw).body || entry.raw.trim(),
      });
    }

    const enabledSkillIds = [...enabledMap.keys()].sort();
    const pinnedSet = new Set<string>();
    for (const id of options.pinnedSkillIds ?? []) {
      if (enabledMap.has(id)) pinnedSet.add(id);
    }
    const slash = parseSlashSkillPrefix(options.prompt, enabledSkillIds);
    if (slash) pinnedSet.add(slash.skillId);

    const blocks: string[] = [];
    if (options.projectRulesEnabled && rules.info.fileName && rules.content) {
      const note = rules.info.truncated ? '\n[...правила проекта обрезаны по лимиту...]' : '';
      blocks.push(`<project_rules file="${rules.info.fileName}">\n${rules.content}${note}\n</project_rules>`);
    }

    for (const id of pinnedSet) {
      const skill = enabledMap.get(id);
      if (!skill) continue;
      try {
        const body = await skill.loadBody();
        const refsNote = skill.references.length && !options.plainChat
          ? `\n\nДоступные справочные файлы (загрузить через read_skill): ${skill.references.join(', ')}`
          : '';
        blocks.push(`<active_skill id="${skill.id}" name="${skill.name}">\n${body}${refsNote}\n</active_skill>`);
      } catch {
        continue;
      }
    }

    const indexEntries = [...enabledMap.values()].filter((skill) => !pinnedSet.has(skill.id));
    if (!options.plainChat && indexEntries.length > 0) {
      const lines = indexEntries.map((skill) => {
        const shortDesc = skill.description.replace(/\s+/g, ' ').slice(0, 260);
        return `- ${skill.id} (${skill.name}): ${shortDesc}`;
      });
      blocks.push(
        `<available_skills>\nДоступные специализированные скиллы. Когда задача подходит под скилл, сначала вызови инструмент read_skill с его skill_id, чтобы получить полные инструкции:\n${lines.join('\n')}\n</available_skills>`,
      );
    }

    const reader: SkillsReader | undefined = !options.plainChat && enabledSkillIds.length > 0
      ? async (skillId: string, reference?: string) => {
          const id = skillIdSchema.safeParse(skillId);
          if (!id.success || !enabledMap.has(id.data)) {
            return { error: 'Скилл не найден или выключен.' };
          }
          const skill = enabledMap.get(id.data)!;
          if (reference) {
            try {
              const ref = await this.readReferenceInternal(id.data, reference, options.projectPath);
              return { skill_id: id.data, path: ref.path, text: ref.text };
            } catch (error) {
              return { error: error instanceof Error ? error.message : 'Не удалось прочитать справочный файл.' };
            }
          }
          try {
            const text = await skill.loadBody();
            return {
              skill_id: id.data,
              name: skill.name,
              text,
              ...(skill.references.length ? { references: skill.references } : {}),
            };
          } catch {
            return { error: 'Не удалось прочитать инструкции скилла.' };
          }
        }
      : undefined;

    return { systemBlock: blocks.join('\n\n'), enabledSkillIds, reader };
  }
}
