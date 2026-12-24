import { watchFile, unwatchFile } from 'node:fs';
import { z } from 'zod';
import { documentRequest } from '../../shared/editor';
import { ProjectTools, EditConflictError } from '../project-tools';

export class UnsavedConflict extends EditConflictError {}
const snapshot = documentRequest.extend({ dirty: z.boolean() }).array();
const key = (path: string) => path.replaceAll('\\', '/').toLowerCase();

// One short commit queue for the window, never held during user review.
export class EditorSync {
  private tail = Promise.resolve();
  private tracked = new Map<string, { dirty: boolean; stop(): void }>();
  private projectId?: string;
  constructor(private active: () => { id: string; path: string | null } | undefined,
    private notify: (id: string, paths: string[], agent: boolean) => void) {}

  enqueue<T>(work: () => Promise<T>) {
    const task = this.tail.then(work);
    this.tail = task.then(() => {}, () => {});
    return task;
  }

  clear() {
    for (const item of this.tracked.values()) item.stop();
    this.tracked.clear();
    this.projectId = undefined;
  }

  track(input: unknown) {
    const docs = snapshot.parse(input);
    const project = this.active();
    if (!docs.length) return this.clear();
    if (!project?.path || docs.some(d => d.projectId !== project.id)) return;
    if (this.projectId !== project.id) this.clear();
    this.projectId = project.id;
    const current = new Set(docs.map(d => key(d.path)));
    for (const [name, item] of this.tracked) {
      if (!current.has(name)) { item.stop(); this.tracked.delete(name); }
    }
    const tools = new ProjectTools(project.path);
    for (const { path, dirty } of docs) {
      const name = key(path);
      const old = this.tracked.get(name);
      if (old) { old.dirty = dirty; continue; }
      const item = { dirty, stop() {} };
      this.tracked.set(name, item);
      const changed = () => {
        if (this.tracked.get(name) === item && this.active()?.id === project.id) this.notify(project.id, [path], false);
      };
      // Poll metadata, not file contents. Unlike fs.watch this survives atomic replacements.
      void tools.resolve(path).then(({ target, info }) => {
        if (!info.isFile() || this.tracked.get(name) !== item) return;
        watchFile(target, { persistent: false, interval: 1200 }, changed);
        item.stop = () => unwatchFile(target, changed);
        changed(); // close the gap between the initial read and registration
      }).catch(changed);
    }
  }

  agent(projectId: string) {
    return (paths: string[], commit: (check: () => void) => Promise<void>) => this.enqueue(async () => {
      const check = () => {
        if (this.active()?.id !== projectId) throw new EditConflictError();
        const blocked = paths.find(path => this.tracked.get(key(path))?.dirty);
        if (blocked) throw new UnsavedConflict(`Несохранённые изменения в редакторе: ${blocked}. Попросите пользователя сохранить файл. Не повторяйте операцию через терминал.`);
      };
      check();
      await commit(check);
      if (this.active()?.id === projectId) this.notify(projectId, paths, true);
    });
  }
}
