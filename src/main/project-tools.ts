import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { join, isAbsolute, win32, relative, sep } from 'node:path';
import { z } from 'zod';
import type { ChatMode } from '../shared/chat-mode';
import { isToolAllowed } from './tool-permissions';

export class EditPreviewError extends Error {}

const MAX_FILE_BYTES = 64 * 1024;
const MAX_RESULT_CHARS = 20_000;
const MAX_ENTRIES = 3000;
const MAX_FILES = 300;
const MAX_DEPTH = 24;
const pathSchema = z.string().max(1024);
export const projectToolSchemas = {
  list_files: z.strictObject({ path: pathSchema.optional() }),
  search_text: z.strictObject({ query: z.string().min(1).max(256), path: pathSchema.optional() }),
  read_file: z.strictObject({ path: pathSchema.min(1) }),
  propose_edit: z.strictObject({ path: pathSchema.min(1), old_text: z.string().min(1).max(8000), new_text: z.string().max(8000) }),
};
export type ProjectToolName = keyof typeof projectToolSchemas;

const toolDescriptions: Record<ProjectToolName, string> = {
  list_files: 'List readable text files under a project-relative directory. Omit path for the project root.',
  search_text: 'Find literal, case-sensitive text in project files. Omit path to search the project root.',
  read_file: 'Read a text file by its project-relative path.',
  propose_edit: 'Preview one exact replacement in an existing text file. old_text must occur exactly once. Waits for the user’s decision; does not write to disk.',
};

export function projectToolDefinitions(mode: ChatMode) {
  return (Object.keys(projectToolSchemas) as ProjectToolName[]).filter((name) => isToolAllowed(mode, name)).map((name) => ({
    type: 'function' as const,
    function: { name, description: toolDescriptions[name], parameters: z.toJSONSchema(projectToolSchemas[name]) },
  }));
}

export function isProjectToolName(name: string): name is ProjectToolName {
  return Object.hasOwn(projectToolSchemas, name);
}

function excluded(name: string): boolean {
  return /^(?:\.git|node_modules|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.amadeus)$/i.test(name)
    || /^\.env/i.test(name)
    || /^(?:\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)|credentials|secrets?|api[-_]?keys?)(?:$|[._-])/i.test(name)
    || /\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ppk|bin|exe|dll|so|zip|7z|png|jpg|jpeg|gif|webp|ico|pdf|woff2?|mp[34]|sqlite|db)$/i.test(name);
}

function parts(path: string): string[] {
  if (path === '' || path === '.') return [];
  if (isAbsolute(path) || win32.isAbsolute(path) || /[:<>"|?*\x00-\x1f]/.test(path)) throw new Error('Недопустимый путь');
  const result = path.split(/[\\/]/);
  if (result.some((part) => !part || part === '.' || part === '..' || /[. ]$/.test(part) || excluded(part)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error('Недопустимый путь');
  return result;
}

export class ProjectTools {
  constructor(private readonly root: string) {}

  async execute(name: ProjectToolName, input: unknown, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    switch (name) {
      case 'read_file': {
        const { path } = projectToolSchemas.read_file.parse(input);
        const text = await this.read(path, signal);
        return { path, text: text.slice(0, MAX_RESULT_CHARS), truncated: text.length > MAX_RESULT_CHARS };
      }
      case 'propose_edit': return this.previewEdit(input, signal);
      case 'list_files': {
        const { path = '' } = projectToolSchemas.list_files.parse(input);
        const { files, truncated } = await this.collect(path, signal);
        return { files, truncated };
      }
      case 'search_text': {
        const { path = '', query } = projectToolSchemas.search_text.parse(input);
        const { files, truncated } = await this.collect(path, signal);
        const matches: { path: string; line: number; text: string }[] = [];
        let size = 0;
        for (const file of files) {
          signal.throwIfAborted();
          const text = await this.read(file, signal).catch(() => undefined);
          signal.throwIfAborted();
          if (text === undefined) continue;
          const lines = text.split(/\r?\n/);
          for (const [index, line] of lines.entries()) {
            const offset = line.indexOf(query);
            if (offset === -1) continue;
            const match = { path: file, line: index + 1, text: line.slice(Math.max(0, offset - 100), offset + 400) };
            size += JSON.stringify(match).length;
            if (size > MAX_RESULT_CHARS || matches.length >= 100) return { matches, truncated: true };
            matches.push(match);
          }
        }
        return { matches, truncated };
      }
      default: throw new Error('Неизвестный инструмент');
    }
  }

  async previewEdit(input: unknown, signal: AbortSignal) {
    const { path, old_text, new_text } = projectToolSchemas.propose_edit.parse(input);
    const text = await this.read(path, signal);
    const offset = text.indexOf(old_text);
    if (offset === -1) throw new EditPreviewError('Исходный фрагмент не найден');
    if (text.indexOf(old_text, offset + 1) !== -1) throw new EditPreviewError('Исходный фрагмент встречается несколько раз');
    if (old_text === new_text) throw new EditPreviewError('Фрагменты совпадают');
    return { path, line: text.slice(0, offset).split(/\r\n|\n|\r/).length, oldText: old_text, newText: new_text };
  }

  private async resolve(path: string) {
    const segments = parts(path);
    if (this.root.split(/[\\/]/).some(excluded)) throw new Error('Папка проекта исключена');
    if (await realpath(this.root) !== this.root || !(await lstat(this.root)).isDirectory()) throw new Error('Папка проекта изменилась');
    let target = this.root;
    let info = await lstat(target);
    for (const segment of segments) {
      target = join(target, segment);
      info = await lstat(target);
      if (info.isSymbolicLink()) throw new Error('Ссылки запрещены');
    }
    const canonical = await realpath(target);
    const local = relative(this.root, canonical);
    if (canonical !== target || local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) throw new Error('Выход за пределы проекта');
    return { target, info };
  }

  private async read(path: string, signal: AbortSignal): Promise<string> {
    const { target, info } = await this.resolve(path);
    if (!info.isFile() || info.nlink !== 1 || info.size > MAX_FILE_BYTES) throw new Error('Файл недоступен или слишком большой');
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const opened = await handle.stat();
      const checked = await this.resolve(path);
      if (!opened.isFile() || opened.nlink !== 1 || opened.ino !== checked.info.ino || opened.dev !== checked.info.dev
        || opened.ino !== info.ino || opened.dev !== info.dev || opened.size > MAX_FILE_BYTES) throw new Error('Файл изменился');
      signal.throwIfAborted();
      const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        signal.throwIfAborted();
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      if (length > MAX_FILE_BYTES) throw new Error('Файл слишком большой');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length));
      if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) || /-----BEGIN [^-\r\n]*PRIVATE KEY-----/.test(text)) throw new Error('Бинарный файл или ключ');
      const final = await this.resolve(path);
      if (final.info.ino !== opened.ino || final.info.dev !== opened.dev) throw new Error('Файл изменился');
      signal.throwIfAborted();
      return text;
    } finally {
      await handle.close();
    }
  }

  private async collect(path: string, signal: AbortSignal) {
    const start = await this.resolve(path);
    if (!start.info.isDirectory()) throw new Error('Выберите папку');
    const files: string[] = [];
    let visited = 0;
    let size = 0;
    let truncated = false;
    const walk = async (folder: string, depth: number): Promise<void> => {
      if (depth > MAX_DEPTH) { truncated = true; return; }
      const { target } = await this.resolve(folder);
      const dir = await opendir(target);
      for await (const entry of dir) {
        signal.throwIfAborted();
        if (++visited > MAX_ENTRIES || files.length >= MAX_FILES || size >= MAX_RESULT_CHARS) { truncated = true; return; }
        if (excluded(entry.name) || entry.isSymbolicLink()) continue;
        const child = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          await walk(child, depth + 1).catch(() => { truncated = true; });
        } else if (entry.isFile()) {
          const text = await this.read(child, signal).catch(() => undefined);
          if (text !== undefined) {
            size += JSON.stringify(child).length;
            if (size > MAX_RESULT_CHARS) { truncated = true; return; }
            files.push(child);
          }
        }
        signal.throwIfAborted();
      }
    };
    await walk(parts(path).join('/'), 0);
    return { files, truncated };
  }
}
