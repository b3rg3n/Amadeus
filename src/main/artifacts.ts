import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { book, bundle, source, sourcePath, type Book, type Bundle } from '../shared/artifacts';

const shelf = z.array(book).max(32);
export const artifactTool = {
  type: 'function' as const, function: {
    name: 'artifact',
    description: 'For interactive web artifacts in Amadeus, not project files. Offline HTML/CSS/JS, relative paths, no network. list before editing, read one file, write one complete file per call. Start with index.html and name, omit id for creation only. Reuse returned id. User runs and publishes draft manually.',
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
  constructor(private file: string) {}
  list() {
    return existsSync(this.file) ? shelf.parse(JSON.parse(readFileSync(this.file, 'utf8'))) : [];
  }
  save(value: Bundle, id?: string, expected?: string, runId?: string) {
    const rows = this.list();
    const current = rows.find(b => b.id === id);
    if (id && (!current || current.revision !== expected)) throw Error('Конфликт версий');
    const item: Book = current ?? { id: randomUUID(), revision: randomUUID(), versions: [] };
    if (!current) rows.push(item);
    const next = { value: bundle.parse(value), date: Date.now(), runId: runId ?? item.draft?.runId ?? item.versions[0]?.runId };
    if (runId) item.draft = next;
    else {
      item.versions = [next, ...item.versions].slice(0, 20);
      delete item.draft;
    }
    item.revision = randomUUID();
    const text = JSON.stringify(shelf.parse(rows));
    if (Buffer.byteLength(text) > 12 * 1024 * 1024) throw Error('Лимит артефактов сессии');
    writeFileSync(this.file + '.tmp', text, { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
    return item.id;
  }
  tool(raw: string, runId: string): string {
    try {
      const input = action.parse(JSON.parse(raw));
      const rows = this.list();
      if (input.op === 'list') return JSON.stringify(rows.map(b => {
        const { name, files } = (b.draft ?? b.versions[0]).value;
        return { id: b.id, name, paths: files.map(f => f.path) };
      }));
      const b = rows.find(row => row.id === input.id);
      const prior = b && (b.draft ?? b.versions[0]).value;
      if (input.op === 'read') {
        const f = prior?.files.find(f => f.path === input.path);
        return JSON.stringify(f && f.content.length <= 16000 ? f : { error: 'File missing or larger than 16000 characters' });
      }
      const files = [...(prior?.files ?? []).filter(f => f.path !== input.path), source.parse(input)];
      const id = this.save({ name: input.name ?? prior?.name ?? 'Артефакт', files }, input.id, b?.revision, runId);
      return JSON.stringify({ id, draft: true, path: input.path });
    } catch { return JSON.stringify({ error: 'Cannot update artifact. Check id, paths, size and index.html.' }); }
  }
}
