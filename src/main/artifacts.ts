import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { book, bundle, source, sourcePath, type Book, type Bundle } from '../shared/artifacts';

const shelf = z.array(book).max(32);
export const artifactTool = {
  type: 'function' as const, function: {
    name: 'artifact',
    description: 'Offline Amadeus web artifact, not project files. Create FIRST with {"op":"write","id":"","name":"Title","path":"index.html","content":"<h1>Hello</h1>"}. Wait for returned id before writing CSS/JS. Reuse that exact id for every subsequent file. One complete file per call. Relative paths, no network. To edit existing: list, then read by id and path. User runs manually. Never repeat failed calls unchanged.',
    parameters: { type: 'object', properties: {
      op: { type: 'string', enum: ['list', 'read', 'write'] }, id: { type: 'string' }, name: { type: 'string' },
      path: { type: 'string' }, content: { type: 'string', maxLength: 12000 },
    }, required: ['op'], additionalProperties: false },
  },
};
const action = z.discriminatedUnion('op', [
  z.object({ op: z.literal('list') }),
  z.object({ op: z.literal('read'), id: z.uuid(), path: sourcePath }),
  source.extend({ op: z.literal('write'), id: z.uuid().optional(), name: z.string().optional() }),
]);

// Synchronous read/compare/rename: only the main process writes this session file.
export class Shelf {
  private touched = false;
  constructor(private file: string, readonly context?: 'origin' | 'dedicated') {}
  fork(row: Book) {
    const rows = this.list();
    if (!rows.length) this.persist([row]);
    else if (rows.length !== 1 || rows[0].id !== row.id) throw Error('Другой артефакт');
  }
  available(runId: string) {
    return this.list().filter(b => this.context !== 'origin' || b.draft?.runId === runId);
  }
  list() {
    return existsSync(this.file) ? shelf.parse(JSON.parse(readFileSync(this.file, 'utf8'))) : [];
  }
  save(value: Bundle, id?: string, expected?: string, runId?: string) {
    const rows = this.list();
    const current = rows.find(b => b.id === id);
    if (id && (!current || current.revision !== expected)) throw Error('Конфликт версий');
    const item: Book = current ?? { id: randomUUID(), revision: randomUUID(), versions: [] };
    if (!current) rows.push(item);
    const currentValue = (item.draft ?? item.versions[0])?.value;
    const next = { value: bundle.parse(value), date: Date.now(), runId: runId ?? item.draft?.runId ?? item.versions[0]?.runId };
    if (runId) item.draft = next;
    else {
      item.versions = [next, ...item.versions].slice(0, 20);
      delete item.draft;
    }
    item.revision = randomUUID();
    if (runId || JSON.stringify(currentValue) !== JSON.stringify(next.value)) delete item.snapshot;
    this.persist(rows);
    if (runId) this.touched = true;
    return item.id;
  }
  private static pending = new Set<string>();
  pendingIds() {
    return this.list().filter(b => Shelf.pending.has(b.revision)).map(b => b.id);
  }
  async upload(id: string, revision: string, send: (value: Bundle) => Promise<string>) {
    const row = this.list().find(b => b.id === id && b.revision === revision);
    if (!row || Shelf.pending.has(revision)) throw Error('Обнови список артефактов');
    if (row.snapshot) return;
    Shelf.pending.add(revision);
    try {
      const snapshot = await send((row.draft ?? row.versions[0]).value);
      const rows = this.list();
      const current = rows.find(b => b.id === id && b.revision === revision);
      if (current) {
        current.snapshot = snapshot;
        this.persist(rows);
      }
    } finally { Shelf.pending.delete(revision); }
  }
  async afterAnswer(runId: string, send: (value: Bundle) => Promise<string>) {
    if (!this.touched) return;
    const changes = this.list().filter(b => b.draft?.runId === runId && !b.snapshot);
    await Promise.allSettled(changes.map(b => this.upload(b.id, b.revision, send)));
  }
  private persist(rows: Book[]) {
    const text = JSON.stringify(shelf.parse(rows));
    if (Buffer.byteLength(text) > 12 * 1024 * 1024) throw Error('Лимит артефактов сессии');
    writeFileSync(this.file + '.tmp', text, { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
  }
  tool(raw: string, runId: string): string {
    try {
      let data;
      try { data = JSON.parse(raw); }
      catch { return JSON.stringify({ error: 'Некорректный JSON. Экранируй кавычки и переносы строк в content.' }); }
      if (data?.op === 'write') {
        if (data.id == null || data.id === '') delete data.id;
        if (data.name == null || data.name === '') delete data.name;
      }
      const parsed = action.safeParse(data);
      if (!parsed.success) {
        const hints: Record<string, string> = {
          op: 'Допустимые op: list, read, write. Создание — write.',
          id: 'Нужен UUID из list или write. Для нового index.html используй пустой id.',
          path: 'Нужен относительный путь до 96 символов: латиница, цифры, дефис, подчёркивание; .html, .css, .js, .json или .txt.',
          content: 'Нужна строка content без нулевых символов.', name: 'Название должно быть строкой.',
        };
        return JSON.stringify({ error: hints[String(parsed.error.issues[0].path[0])] ?? hints.op });
      }
      const input = parsed.data;
      const rows = this.available(runId);
      if (input.op === 'list') return JSON.stringify(rows.map(b => {
        const { name, files } = (b.draft ?? b.versions[0]).value;
        return { id: b.id, name, paths: files.map(f => f.path) };
      }));
      const b = rows.find(row => row.id === input.id);
      if (input.id && !b) return JSON.stringify({ error: 'Артефакт не найден. Получи актуальный id через list.' });
      const prior = b && (b.draft ?? b.versions[0]).value;
      if (input.op === 'read') {
        const f = prior?.files.find(f => f.path === input.path);
        return JSON.stringify(f && f.content.length <= 16000 ? f : { error: f ? 'Файл больше 16000 символов.' : 'Файл не найден. Проверь путь через list.' });
      }
      if (!b && input.path !== 'index.html') return JSON.stringify({ error: 'Сначала создай index.html через write, затем укажи возвращённый id для остальных файлов.' });
      if (!b && this.context && rows.length) return JSON.stringify({error:'Один артефакт на чат. Для правки используй id из list, для другой работы попроси открыть новый чат.'});
      if (!b && rows.length >= 32) return JSON.stringify({ error: 'Достигнут лимит 32 артефактов сессии.' });
      if (input.name !== undefined && (!input.name.trim() || input.name.trim().length > 120)) return JSON.stringify({ error: 'Название: от 1 до 120 символов.' });
      if (input.content.length > 12000) return JSON.stringify({ error: 'До 12000 символов на write. Раздели код на файлы.' });
      const files = [...(prior?.files ?? []).filter(f => f.path !== input.path), source.parse(input)];
      const id = this.save({ name: input.name ?? prior?.name ?? 'Артефакт', files }, input.id, b?.revision, runId);
      return JSON.stringify({ id, draft: true, path: input.path });
    } catch (error) {
      const message = error instanceof z.ZodError ? 'Проверь данные: до 32 файлов с уникальными именами, до 250000 символов в сумме. Возможна ошибка локального хранилища.'
        : error instanceof Error && error.message === 'Лимит артефактов сессии' ? 'Превышен лимит хранилища сессии (12 МиБ).' : 'Ошибка локального хранилища артефактов. Не повторяй вызов.';
      return JSON.stringify({ error: message });
    }
  }
}
