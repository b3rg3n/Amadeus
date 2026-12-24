import { chmodSync, closeSync, constants, fstatSync, linkSync, lstatSync, openSync, readSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync, type Stats } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, opendir, realpath } from 'node:fs/promises';
import { dirname, join, isAbsolute, win32, relative, sep } from 'node:path';
import { z } from 'zod';
import type { ChatMode } from '../shared/chat-mode';
import { isToolAllowed } from './tool-permissions';

export class EditPreviewError extends Error {}
export class EditConflictError extends Error {}

export class DirectoryExistsError extends EditPreviewError {}

interface PreparedCreation {
  preview: { create: true; directories?: string[]; path: string; line: number; oldText: string; newText: string };
  parent: { target: string; info: Stats };
}
interface PreparedMove {
  preview: { path: string; destination: string; line: number; oldText: string; newText: string };
  source: PreparedReplacement['original'];
  destinationParent: PreparedCreation['parent'];
}
interface PreparedDeletion {
  deletion: PreparedReplacement['original'];
  preview: { trash: true; path: string; line: number; oldText: string; newText: string };
}
export type PreparedEdit = PreparedDeletion | PreparedCreation | PreparedReplacement | PreparedMove;
interface PreparedReplacement {
  preview: { path: string; line: number; oldText: string; newText: string };
  original: { target: string; text: string; info: Stats };
  replacement: string;
}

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
  delete_file: z.strictObject({ path: pathSchema.min(1) }),
  move_file: z.strictObject({ path: pathSchema.min(1), destination: pathSchema.min(1) }),
  create_directory: z.strictObject({ path: pathSchema.min(1) }),
  create_file: z.strictObject({ path: pathSchema.min(1), content: z.string().max(8000) }),
  propose_edit: z.strictObject({ path: pathSchema.min(1), old_text: z.string().min(1).max(8000), new_text: z.string().max(8000) }),
};
export type ProjectToolName = keyof typeof projectToolSchemas;

const toolDescriptions: Record<ProjectToolName, string> = {
  list_files: 'List readable text files under a project-relative directory. Omit path for the project root.',
  search_text: 'Find literal, case-sensitive text in project files. Omit path to search the project root.',
  read_file: 'Read a text file by its project-relative path.',
  delete_file: 'Send one project-relative UTF-8 file (max 64 KiB) to the recycle bin. Always requires manual confirmation. Check deleted before reporting success. Never retry via terminal.',
  move_file: 'Rename or move a UTF-8 text file (max 64 KiB). Use project-relative path and destination including filename in an existing directory. Never overwrites. Subject to edit approval. Check moved before reporting success.',
  create_directory: 'Create a project-relative directory including missing parents, subject to edit approval. Check created or alreadyExists before using the directory.',
  create_file: 'Create a new UTF-8 text file in an existing project directory. Use a project-relative path and full content. Never overwrites. Subject to edit approval. Check created before reporting success.',
  propose_edit: 'Propose one replacement in an existing text file. old_text must occur exactly once. The change is applied according to the user approval settings and only if the file is unchanged.',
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
  constructor(private readonly root: string, private readonly trashItem?: (target: string) => Promise<void>,
    private readonly coordinate?: (paths: string[], commit: (check: () => void) => Promise<void>) => Promise<void>) {}

  async workingDirectory(): Promise<string> {
    return (await this.resolve('')).target;
  }

  async execute(name: ProjectToolName, input: unknown, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    switch (name) {
      case 'read_file': {
        const { path } = projectToolSchemas.read_file.parse(input);
        const text = await this.read(path, signal);
        return { path, text: text.slice(0, MAX_RESULT_CHARS), truncated: text.length > MAX_RESULT_CHARS };
      }
      case 'delete_file': return (await this.previewDeletion(input, signal)).preview;
      case 'move_file': return (await this.previewMove(input, signal)).preview;
      case 'create_directory': return (await this.previewDirectory(input, signal)).preview;
      case 'create_file': return (await this.previewCreation(input, signal)).preview;
      case 'propose_edit': return (await this.previewEdit(input, signal)).preview;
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

  async previewEdit(input: unknown, signal: AbortSignal): Promise<PreparedEdit> {
    const { path, old_text, new_text } = projectToolSchemas.propose_edit.parse(input);
    const original = await this.readSnapshot(path, signal);
    const { text } = original;
    const eol = text.match(/\r\n|\n|\r/)?.[0] ?? '\n';
    const oldText = text.includes(old_text) ? old_text : old_text.replace(/\r\n|\n|\r/g, eol);
    const offset = text.indexOf(oldText);
    if (offset === -1) throw new EditPreviewError('Исходный фрагмент не найден');
    if (text.indexOf(oldText, offset + 1) !== -1) throw new EditPreviewError('Исходный фрагмент встречается несколько раз');
    const end = offset + oldText.length;
    if ([offset, end].some((position) => text.slice(position - 1, position + 1) === '\r\n')) {
      throw new EditPreviewError('Фрагмент разрывает перевод строки');
    }
    const newText = new_text.replace(/\r\n|\n|\r/g, oldText.match(/\r\n|\n|\r/)?.[0] ?? eol);
    if (oldText === newText) throw new EditPreviewError('Фрагменты совпадают');
    const replacement = text.slice(0, offset) + newText + text.slice(end);
    if (Buffer.byteLength(replacement) > MAX_FILE_BYTES) throw new EditPreviewError('Результат слишком большой');
    if (invalidText(replacement)) throw new EditPreviewError('Результат содержит бинарные данные или ключ');
    return { original, replacement, preview: { path, line: text.slice(0, offset).split(/\r\n|\n|\r/).length, oldText, newText } };
  }

  async previewCreation(input: unknown, signal: AbortSignal): Promise<PreparedCreation> {
    signal.throwIfAborted();
    const { path, content } = projectToolSchemas.create_file.parse(input);
    const segments = parts(path);
    const name = segments.pop();
    if (!name || /^(?:conin\$|conout\$|con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name)) {
      throw new EditPreviewError('Недопустимое имя файла');
    }
    if (invalidText(content) || Buffer.from(content).toString() !== content) throw new EditPreviewError('Недопустимое содержимое файла');
    const parent = await this.resolve(segments.join('/')).catch(() => { throw new EditPreviewError('Папка не существует или недоступна'); });
    if (!parent.info.isDirectory()) throw new EditPreviewError('Ожидалась папка');
    const existing = await lstat(join(parent.target, name)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    signal.throwIfAborted();
    if (existing) throw new EditPreviewError('Путь уже занят. Файл не создан.');
    return { parent, preview: { create: true, path, line: 1, oldText: '', newText: content } };
  }

  async previewDirectory(input: unknown, signal: AbortSignal): Promise<PreparedCreation> {
    signal.throwIfAborted();
    const { path } = projectToolSchemas.create_directory.parse(input);
    const segments = parts(path);
    if (!segments.length || segments.length > MAX_DEPTH || segments.some((name) =>
      name.length > 255 || Buffer.from(name).toString() !== name || /^(?:conin\$|conout\$|con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name))) {
      throw new EditPreviewError('Недопустимое имя или глубина папки');
    }
    let parent = await this.resolve('');
    for (const [index, name] of segments.entries()) {
      signal.throwIfAborted();
      const entry = await lstat(join(parent.target, name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!entry) {
        const directories = segments.slice(index).map((_, offset) => segments.slice(0, index + offset + 1).join('/'));
        return { parent, preview: { create: true, directories, path, line: 1, oldText: '', newText: '' } };
      }
      if (!entry.isDirectory() || entry.isSymbolicLink()) throw new EditPreviewError('Путь занят файлом или ссылкой');
      parent = await this.resolve(segments.slice(0, index + 1).join('/'));
    }
    throw new DirectoryExistsError('Папка уже существует');
  }

  private async applyDirectory(edit: PreparedCreation, directories: string[], signal: AbortSignal): Promise<void> {
    let expected = edit.parent;
    // Never follow a newly introduced directory or junction via recursive mkdir.
    for (const path of directories) {
      const segments = parts(path);
      const name = segments.pop()!;
      const current = await this.resolve(segments.join('/')).catch(() => { throw new EditConflictError(); });
      if (current.target !== expected.target || !current.info.isDirectory() || current.info.dev !== expected.info.dev || current.info.ino !== expected.info.ino) {
        throw new EditConflictError();
      }
      signal.throwIfAborted();
      await mkdir(join(current.target, name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'EEXIST') throw new EditConflictError();
        throw error;
      });
      expected = await this.resolve(path);
      if (!expected.info.isDirectory()) throw new EditConflictError();
    }
  }

  private async applyCreation(edit: PreparedCreation, signal: AbortSignal, check: () => void): Promise<void> {
    if (edit.preview.directories) return this.applyDirectory(edit, edit.preview.directories, signal);
    const segments = parts(edit.preview.path);
    const name = segments.pop()!;
    const { target, info } = edit.parent;
    const current = await this.resolve(segments.join('/')).catch(() => { throw new EditConflictError(); });
    if (current.target !== target || !current.info.isDirectory() || current.info.dev !== info.dev || current.info.ino !== info.ino) {
      throw new EditConflictError();
    }
    signal.throwIfAborted();
    check();
    const temporary = join(target, `.amadeus-create-${randomUUID()}.tmp`);
    const staged = openSync(temporary, 'wx', 0o600);
    try {
      try { writeFileSync(staged, edit.preview.newText); } finally { closeSync(staged); }
      const checked = lstatSync(target);
      if (realpathSync(target) !== target || !checked.isDirectory() || checked.dev !== info.dev || checked.ino !== info.ino) throw new EditConflictError();
      // Publish complete contents atomically; unlike rename, link never replaces a destination.
      linkSync(temporary, join(target, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new EditConflictError();
      throw error;
    } finally {
      try { rmSync(temporary, { force: true }); } catch { /* Best-effort cleanup. */ }
    }
  }

  async previewDeletion(input: unknown, signal: AbortSignal): Promise<PreparedDeletion> {
    signal.throwIfAborted();
    const { path } = projectToolSchemas.delete_file.parse(input);
    const deletion = await this.readSnapshot(path, signal);
    return { deletion, preview: { trash: true, path, line: 1, oldText: deletion.text, newText: '' } };
  }

  async previewMove(input: unknown, signal: AbortSignal): Promise<PreparedMove> {
    signal.throwIfAborted();
    const { path, destination } = projectToolSchemas.move_file.parse(input);
    if (path === destination) throw new EditPreviewError('Пути совпадают');
    const source = await this.readSnapshot(path, signal);
    const { parent: destinationParent } = await this.previewCreation({ path: destination, content: '' }, signal);
    if (source.info.dev !== destinationParent.info.dev) throw new EditPreviewError('Перенос между дисками не поддерживается');
    return { source, destinationParent, preview: { path, destination, line: 1, oldText: '', newText: '' } };
  }

  private async applyMove(edit: PreparedMove, signal: AbortSignal, check: () => void): Promise<void> {
    const { source, destinationParent: parent, preview } = edit;
    const segments = parts(preview.destination);
    const destination = join(parent.target, segments.pop()!);
    const current = await this.resolve(segments.join('/')).catch(() => { throw new EditConflictError(); });
    if (current.target !== parent.target || current.info.dev !== parent.info.dev || current.info.ino !== parent.info.ino
      || !current.info.isDirectory()) throw new EditConflictError();
    try {
      if (!matchesSnapshot(source) || realpathSync(parent.target) !== parent.target) throw new EditConflictError();
    } catch { throw new EditConflictError(); }
    signal.throwIfAborted();
    check();
    // renameSync can overwrite a racing destination. Publish a second name exclusively instead.
    try {
      linkSync(source.target, destination);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new EditConflictError();
      throw error;
    }
    const linked = (path: string) => {
      const info = lstatSync(path);
      return info.isFile() && info.dev === source.info.dev && info.ino === source.info.ino && realpathSync(path) === path;
    };
    try {
      if (!linked(destination) || !linked(source.target)) throw new EditConflictError();
      unlinkSync(source.target);
    } catch (error) {
      // Roll back only our own link, never a replacement or the last copy.
      if (linked(source.target) && linked(destination)) unlinkSync(destination);
      throw error;
    }
  }

  async applyEdit(edit: PreparedEdit, signal: AbortSignal): Promise<void> {
    const paths = [edit.preview.path];
    if ('source' in edit) paths.push(edit.preview.destination);
    if (this.coordinate) return this.coordinate(paths, check => this.commit(edit, signal, check));
    return this.commit(edit, signal, () => {});
  }

  private async commit(edit: PreparedEdit, signal: AbortSignal, check: () => void) {
    signal.throwIfAborted();
    if ('source' in edit) return this.applyMove(edit, signal, check);
    if ('parent' in edit) return this.applyCreation(edit, signal, check);
    const current = await this.readSnapshot(edit.preview.path, signal).catch(() => { throw new EditConflictError(); });
    const original = 'deletion' in edit ? edit.deletion : edit.original;
    const { target, info } = current;
    if (target !== original.target || current.text !== original.text || !sameFile(info, original.info)) throw new EditConflictError();
    check();
    if ('deletion' in edit) {
      if (!this.trashItem) throw new Error('Recycle bin unavailable');
      try {
        if (!matchesSnapshot(original)) throw new EditConflictError();
      } catch { throw new EditConflictError(); }
      signal.throwIfAborted();
      return this.trashItem(target);
    }
    this.replaceSnapshot(original, edit.replacement, signal);
  }

  async saveEditorText(path: string, transform: (raw: string) => string) {
    const signal = new AbortController().signal;
    const limit = 2 * 1024 * 1024;
    const original = await this.readSnapshot(path, signal, limit);
    const replacement = transform(original.text);
    if (Buffer.byteLength(replacement) > limit) throw new Error('Файл больше 2 МиБ');
    if (invalidText(replacement) || Buffer.from(replacement).toString() !== replacement) throw new Error('Недопустимое содержимое файла');
    this.replaceSnapshot(original, replacement, signal);
    return replacement;
  }

  private replaceSnapshot(original: PreparedReplacement['original'], replacement: string, signal: AbortSignal) {
    const { target, info } = original;
    const temporary = join(dirname(target), `.amadeus-edit-${randomUUID()}.tmp`);
    signal.throwIfAborted();
    const staged = openSync(temporary, 'wx', info.mode & 0o777);
    try {
      try { writeFileSync(staged, replacement); } finally { closeSync(staged); }
      if (process.platform !== 'win32') chmodSync(temporary, info.mode & 0o777);
      // Check again after staging, immediately before the atomic replacement.
      try {
        if (!matchesSnapshot(original)) throw new EditConflictError();
      } catch {
        throw new EditConflictError();
      }
      signal.throwIfAborted();
      renameSync(temporary, target);
    } finally {
      try { rmSync(temporary, { force: true }); } catch { /* Best-effort cleanup after a filesystem error. */ }
    }
  }

  static allowedEntry(name: string) {
    try { return parts(name).length === 1; } catch { return false; }
  }

  async editorText(path: string) {
    const limit = 2 * 1024 * 1024;
    const { info } = await this.resolve(path);
    if (info.size > limit) throw new Error('Файл больше 2 МиБ');
    return (await this.readSnapshot(path, new AbortController().signal, limit)).text;
  }

  async resolve(path: string) {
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
    // Preserve the existing tool output contract for files with a UTF-8 BOM.
    return (await this.readSnapshot(path, signal)).text.replace(/^\ufeff/, '');
  }

  private async readSnapshot(path: string, signal: AbortSignal, limit = MAX_FILE_BYTES) {
    const { target, info } = await this.resolve(path);
    if (!info.isFile() || info.nlink !== 1 || info.size > limit) throw new Error('Файл недоступен или слишком большой');
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const opened = await handle.stat();
      const checked = await this.resolve(path);
      if (!opened.isFile() || opened.nlink !== 1 || opened.ino !== checked.info.ino || opened.dev !== checked.info.dev
        || opened.ino !== info.ino || opened.dev !== info.dev || opened.size > limit) throw new Error('Файл изменился');
      signal.throwIfAborted();
      const buffer = Buffer.alloc(opened.size + 1);
      let length = 0;
      while (length < buffer.length) {
        signal.throwIfAborted();
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      if (length > opened.size) throw new Error('Файл слишком большой');
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, length));
      if (invalidText(text)) throw new Error('Бинарный файл или ключ');
      const final = await this.resolve(path);
      if (length !== opened.size || !sameFile(final.info, opened)) throw new Error('Файл изменился');
      signal.throwIfAborted();
      return { target, text, info: final.info };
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

function matchesSnapshot({ target, text, info }: PreparedReplacement['original']): boolean {
  if (realpathSync(target) !== target || !sameFile(lstatSync(target), info)) return false;
  const file = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!sameFile(fstatSync(file), info)) return false;
    const buffer = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const bytes = readSync(file, buffer, length, buffer.length - length, length);
      if (!bytes) break;
      length += bytes;
    }
    return buffer.subarray(0, length).equals(Buffer.from(text)) && realpathSync(target) === target && sameFile(lstatSync(target), info);
  } finally {
    closeSync(file);
  }
}

function sameFile(a: Stats, b: Stats): boolean {
  return a.isFile() && a.nlink === 1 && a.ino === b.ino && a.dev === b.dev && a.size === b.size
    && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.mode === b.mode;
}

function invalidText(text: string): boolean {
  return /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) || /-----BEGIN [^-\r\n]*PRIVATE KEY-----/.test(text);
}
