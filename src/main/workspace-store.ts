import { restoreCandidate } from './chat-backup';
import { summarizeAgent } from '../shared/agent-journal';
import { requestHistory } from '../shared/history';
import { followingMessages, questionOnly } from '../shared/rollback';
import type { Rollback } from '../shared/account';
import type { Snapshot } from '../shared/account-data';

import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import type { ChatEvent, ChatMessage, ChatRequest } from '../shared/chat';
import { usesProjectTools } from '../shared/chat-mode';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import {
  LOCAL_PROJECT_ID, projectSchema, selectionSchema, sessionSchema,
  type Project, type Selection, type Session, type StartSessionChat, type UpdatePreferences, type Workspace,
} from '../shared/workspace';

function matches(t: Session['turns'][number], other?: Snapshot['turns'][number]) {
  return other && outcomeOf(t) === (other.outcome ?? undefined) && t.runId === other.runId && t.prompt === other.prompt &&
    (outcomeOf(t) === 'empty' ? '' : t.answer) === other.answer && (t.providerId ?? PLUSVIBE_PROFILE.id) === other.providerId &&
    t.modelId === (other.modelId ?? undefined);
}

type Outcome = Snapshot['turns'][number]['outcome'];
function outcomeOf(turn: Session['turns'][number]): Outcome {
  if (turn.status === 'running') return 'pending';
  if (turn.status === 'done') return turn.answer.trim() ? undefined : 'empty';
  if (turn.status !== 'error') return turn.status;
  switch (turn.error) {
    case 'balance': case 'network': case 'quota': case 'timeout': case 'rate-limited': case 'context-limit': case 'agent-limit': return turn.error;
    default: return 'error';
  }
}
function restoreOutcome(value: Outcome) {
  if (!value || value === 'empty') return { status: 'done' };
  if (value === 'prompt' || value === 'cancelled' || value === 'interrupted') return { status: value };
  if (value === 'pending') throw new Error('Generation pending');
  return { status: 'error', error: value === 'error' ? undefined : value };
}

const indexSchema = z.object({ projects: z.array(projectSchema), selection: selectionSchema });
const localProject: Project = { id: LOCAL_PROJECT_ID, name: 'Локальный чат', path: null };
function preview(session: Session, prompt: string, file?: string): Partial<Session> {
  if (session.titleSource || session.title !== 'Новая сессия') return {};
  const text = (prompt.trim() || file || 'Вложение').replace(/\s+/g, ' ');
  const title = text.length > 64 ? text.slice(0, 63).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…' : text;
  return { title, titleSource: 'preview' };
}

const initialSelection: Selection = { projectId: LOCAL_PROJECT_ID, sessionId: null };

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function writeJson(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export class MissingSessionError extends Error {}

export class WorkspaceStore {
  private readonly indexPath: string;
  private readonly sessionsDir: string;
  private projects: Project[] = [localProject];
  private selection = initialSelection;
  private readonly sessions = new Map<string, Session>();
  private skippedSessions = 0;
  private initialized = false;
  private pending = Promise.resolve();
  private checkpoint?: ReturnType<typeof setTimeout>;

  constructor(private readonly directory: string, private readonly onCheckpointError: () => void,
    private readonly onPreview?: (id: string, title: string) => void) {
    this.indexPath = join(directory, 'workspace.json');
    this.sessionsDir = join(directory, 'sessions');
  }

  get selectedProject() {
    return this.projects.find(project => project.id === this.selection.projectId);
  }

  get selectedProjectPath() {
    return this.projects.find(project => project.id === this.selection.projectId)?.path;
  }

  load(): Promise<Workspace> {
    return this.enqueue(() => structuredClone({
      projects: this.projects.filter(p => !p.hidden), sessions: [...this.sessions.values()], selection: this.selection, skippedSessions: this.skippedSessions,
    }));
  }

  projectForSession(sessionId: string): Promise<Project> {
    return this.enqueue(() => this.getProject(this.getSession(sessionId).projectId));
  }

  changeProject(input: import('../shared/workspace').ProjectChange): Promise<void> {
    return this.enqueue(async () => {
      const project = this.getProject(input.projectId);
      if (!project.path) throw new Error('Проект недоступен');
      const hide = input.action === 'hide';
      if (hide && [...this.sessions.values()].some(s => s.projectId === project.id && s.turns.at(-1)?.status === 'running')) {
        throw new Error('Дождитесь завершения ответа');
      }
      const updated = hide ? { ...project, hidden: true } : {
        ...project, memory: input.memory,
        versions: project.memory && JSON.stringify(project.memory) !== JSON.stringify(input.memory)
          ? [{ at: new Date().toISOString(), notes: project.memory }, ...(project.versions ?? [])].slice(0, 10)
          : project.versions,
      };
      const selection = hide && project.id === this.selection.projectId ? { projectId: LOCAL_PROJECT_ID, sessionId: this.latestSession(LOCAL_PROJECT_ID)?.id ?? null } : this.selection;
      await this.saveIndex(this.projects.map(p => p === project ? updated : p), selection);
    });
  }

  openProject(path: string): Promise<{ project: Project; selection: Selection }> {
    return this.enqueue(async () => {
      const folder = await realpath(path);
      if (!(await stat(folder)).isDirectory()) throw new Error('Выберите папку проекта');
      const existing = this.projects.find((project) => project.path === folder);
      const project = existing ? { ...existing, hidden: false } : { id: randomUUID(), name: basename(folder) || folder, path: folder };
      const projects = existing ? this.projects.map(p => p === existing ? project : p) : [...this.projects, project];
      const selection = { projectId: project.id, sessionId: this.latestSession(project.id)?.id ?? null };
      await this.saveIndex(projects, selection);
      return { project, selection };
    });
  }

  select(selection: Selection): Promise<Selection> {
    return this.enqueue(async () => {
      this.getProject(selection.projectId);
      if (selection.sessionId && this.getSession(selection.sessionId).projectId !== selection.projectId) {
        throw new Error('Сессия принадлежит другому проекту');
      }
      await this.saveIndex(this.projects, selection);
      return selection;
    });
  }

  pullPrefix(id: string) {
    return this.enqueue(() => this.getSession(id).turns.map(({ runId, prompt, answer }) => ({ runId, prompt, answer })));
  }

  rollback(input: Rollback, copy?: Snapshot, commit?: () => Promise<string>) {
    return this.enqueue(async () => {
      const local = this.getSession(input.id);
      const index = local.turns.findIndex(t => t.runId === input.runId);
      const target = local.turns[index];
      if (!target || local.turns.at(-1)?.runId !== input.last ||
          local.turns.some(t => t.status === 'running') || this.unsaved.has(input.id) ||
          (target.status === 'prompt' && input.side === 'assistant') ||
          followingMessages(local.turns).get(input.runId)?.[input.side] !== input.count) throw new Error('History changed');
      if (input.remote) {
        if (!commit || !copy || copy.revision !== input.remote.revision || copy.syncKey !== (local.syncKey ?? local.id) ||
            (local.cacheOwner && local.cacheOwner !== input.remote.owner) || local.turns.length !== copy.turns.length ||
            local.turns.some((t, i) => !matches(t, copy.turns[i]))) throw new Error('Cloud mismatch');
      } else if (local.cacheOwner || local.syncKey || local.appliedFeed) throw new Error('Cloud required');
      const turns = local.turns.slice(0, index + 1);
      if (input.side === 'user') turns[index] = questionOnly(target);
      const next = sessionSchema.parse({ ...local, turns, updatedAt: new Date().toISOString() });
      if (commit && input.remote) next.appliedFeed = { owner: input.remote.owner, revision: await commit() };
      await this.saveSession(next);
      return structuredClone(next);
    });
  }

  exportChat(id: string, expectedUpdate?: string) {
    return this.enqueue(() => {
      const session = this.getSession(id);
      if (expectedUpdate && expectedUpdate !== session.updatedAt) throw new Error('История изменилась');
      const turns = session.turns.map(turn => {
        const { runId, prompt, answer, modelId, providerId, attachments, activity, mode, usage } = turn;
        const outcome = outcomeOf(turn);
        return {
          ...(mode === 'agent' && outcome !== 'pending' && { journal: summarizeAgent(activity ?? [], usage) }),
          runId, prompt, outcome, answer: outcome === 'pending' || outcome === 'empty' ? '' : answer, modelId, providerId: providerId ?? PLUSVIBE_PROFILE.id,
          ...(attachments?.length ? { localAttachments: structuredClone(attachments) } : {}),
        };
      });
      return { ...(session.cacheOwner && { cacheOwner: session.cacheOwner }), syncKey: session.syncKey ?? id, title: session.title, turns, skipped: session.turns.length - turns.length };
    });
  }

  hydrateAttachment(sessionId: string, runId: string, mediaId: string, attachment: import('../shared/attachment').Attachment): Promise<Session> {
    return this.enqueue(async () => {
      const session = this.getSession(sessionId);
      const turn = session.turns.find(t => t.runId === runId);
      if (!turn || !turn.attachments) throw new Error('Вложение не найдено');
      const index = turn.attachments.findIndex(a => a.mediaId === mediaId);
      if (index === -1) throw new Error('Вложение не найдено');
      const updatedAttachments = [...turn.attachments];
      updatedAttachments[index] = attachment;
      const updated: Session = {
        ...session,
        turns: session.turns.map(t => t.runId === runId ? { ...t, attachments: updatedAttachments } : t),
      };
      await this.saveSession(sessionSchema.parse(updated));
      return structuredClone(updated);
    });
  }

  recordAttachmentIds(sessionId: string, assignments: { runId: string; index: number; mediaOwner: string; mediaId: string; size: number; sha256: string }[]): Promise<void> {
    if (!assignments.length) return Promise.resolve();
    return this.enqueue(async () => {
      const session = this.sessions.get(sessionId);
      if (!session) return;
      let changed = false;
      const turns = session.turns.map(turn => {
        const forTurn = assignments.filter(a => a.runId === turn.runId);
        if (!forTurn.length || !turn.attachments) return turn;
        const nextAttachments = [...turn.attachments];
        for (const item of forTurn) {
          const existing = nextAttachments[item.index];
          if (!existing || existing.type === 'cloud' || existing.mediaId === item.mediaId) continue;
          nextAttachments[item.index] = { ...existing, mediaOwner: item.mediaOwner, mediaId: item.mediaId, size: item.size, sha256: item.sha256 };
          changed = true;
        }
        return { ...turn, attachments: nextAttachments };
      });
      if (changed) await this.saveSession({ ...session, turns });
    });
  }

  importChat(copy: import('../shared/account-data').Snapshot, pull?: { localId?: string; last?: string; revision?: string; projectId?: string }, cacheOwner?: string): Promise<Session> {
    const toCloudAttachments = (items?: import('../shared/account-data').SyncAttachment[]) =>
      items?.length ? items.map(a => ({
        name: a.name, type: 'cloud' as const, mediaId: a.id, kind: a.kind,
        contentType: a.contentType, size: a.size, sha256: a.sha256,
      })) : undefined;
    return this.enqueue(async () => {
      const appliedFeed = cacheOwner && pull?.revision ? { owner: cacheOwner, revision: pull.revision } : undefined;
      if (pull?.localId) {
        const local = this.getSession(pull.localId);
        if (local.cacheOwner && local.cacheOwner !== cacheOwner) throw new Error("Account changed");
        if ((local.syncKey ?? local.id) !== copy.syncKey || !pull.last || local.turns.at(-1)?.runId !== pull.last ||
            local.turns.some(t => t.status === 'running')) throw new Error('History mismatch');
        // A shorter/divergent snapshot alone is not proof of a rollback.
        const done = local.turns.slice();
        for (let i = 0; i < done.length; i++) {
          const other = copy.turns[i];
          if (matches(done[i], other)) continue;
          if (!copy.revision || copy.revision !== pull.revision) throw new Error('Stale revision');
          if (other?.outcome === 'prompt' && matches(questionOnly(done[i]), other)) {
            done[i] = questionOnly(done[i]);
            continue;
          }
          if (!i || copy.retiredHead !== pull.last) throw new Error('History mismatch');
          done.length = i;
          break;
        }
        const extra = copy.turns.slice(done.length);
        // Reconcile remote placeholders without discarding downloaded or local files.
        const journals = new Map(copy.turns.map(t => [t.runId, t.journal]));
        const remoteFiles = new Map(copy.turns.map(t => [t.runId, toCloudAttachments(t.attachments) ?? []]));
        const existing = done.map(turn => {
          const remote = remoteFiles.get(turn.runId);
          if (!remote) return turn;
          const kept = turn.attachments?.filter(a => a.type !== 'cloud') ?? [];
          const missing = remote.filter(f => !kept.some(a => a.mediaId === f.mediaId));
          const attachments = [...kept, ...missing];
          return { ...turn, cloudJournal: journals.get(turn.runId) ?? turn.cloudJournal, attachments: attachments.length ? attachments : undefined };
        });
        const ids = new Set(local.turns.map(t => t.runId));
        if (extra.some(t => ids.has(t.runId))) throw new Error('Duplicate run');
        const merged = sessionSchema.parse({ ...local, appliedFeed, updatedAt: extra.length || done.length !== local.turns.length || done.some((t, i) => t !== local.turns[i]) ? new Date().toISOString() : local.updatedAt, turns: [
          ...existing, ...extra.map(({ runId, prompt, answer, providerId, modelId, outcome, attachments, journal: cloudJournal }) => ({
          cloudJournal,
            runId, prompt, answer, providerId, modelId: modelId ?? undefined,
            ...(attachments?.length ? { attachments: toCloudAttachments(attachments) } : {}),
            ...restoreOutcome(outcome),
          })),
        ] });
        await this.saveSession(merged);
        return structuredClone(merged);
      }
      if (pull && [...this.sessions.values()].some(s => (!s.cacheOwner || s.cacheOwner === cacheOwner) && (s.syncKey ?? s.id) === copy.syncKey))
        throw new Error('Already imported');
      // Never restore project paths, tool activity, approvals or executable settings from the API.
      const session = sessionSchema.parse({
        id: randomUUID(), cacheOwner, appliedFeed, syncKey: copy.syncKey, projectId: pull?.projectId ? this.getProject(pull.projectId).id : LOCAL_PROJECT_ID,
        providerId: PLUSVIBE_PROFILE.id, modelId: '', title: copy.title, titleSource: 'manual',
        updatedAt: new Date().toISOString(),
        turns: copy.turns.map(({ runId, prompt, answer, providerId, modelId, outcome, attachments, journal: cloudJournal }) => ({
          cloudJournal,
          runId, prompt, answer, providerId, modelId: modelId ?? undefined,
          ...(attachments?.length ? { attachments: toCloudAttachments(attachments) } : {}),
          ...restoreOutcome(outcome),
        })),
      });
      await this.saveSession(session);
      return structuredClone(session);
    });
  }

  restoreChats(chats: import('./chat-backup').PortableChat[]) {
    return this.enqueue(async () => {
      const known = new Set([...this.sessions.values()].map(s => s.restoredFrom));
      let added = 0, failed = 0;
      for (const copy of chats) {
        const session = restoreCandidate(copy, this.sessions.get(copy.id));
        if (!session || known.has(session.restoredFrom)) continue;
        try {
          await this.saveSession(session);
          known.add(session.restoredFrom);
          added++;
        } catch { failed++; }
      }
      return { added, failed, skipped: chats.length - added - failed };
    });
  }

  createSession(projectId: string): Promise<Session> {
    return this.enqueue(async () => {
      this.getProject(projectId);
      const session: Session = {
        id: randomUUID(), projectId, providerId: PLUSVIBE_PROFILE.id, modelId: '',
        title: 'Новая сессия', updatedAt: new Date().toISOString(), turns: [],
      };
      await this.saveSession(session);
      return session;
    });
  }

  updatePreferences({ sessionId, providerId, changes }: UpdatePreferences): Promise<void> {
    return this.enqueue(async () => {
      const session = this.getSession(sessionId);
      const preferences = { ...session.preferences };
      preferences[providerId] = { ...preferences[providerId], ...changes };
      await this.saveSession({ ...session, preferences });
    });
  }

  titlePrompt(sessionId: string, runId: string): Promise<string | undefined> {
    return this.enqueue(() => {
      const session = this.sessions.get(sessionId);
      const first = session?.turns[0];
      if (session?.titleSource !== 'preview' || first?.runId !== runId || first.status !== 'done') return;
      return first.prompt.trim().slice(0, 1500);
    });
  }

  applyGeneratedTitle(sessionId: string, runId: string, title: string): Promise<boolean> {
    return this.enqueue(async () => {
      const session = this.sessions.get(sessionId);
      if (session?.titleSource !== 'preview' || session.turns[0]?.runId !== runId) return false;
      await this.saveSession({ ...session, title, titleSource: 'generated' });
      return true;
    });
  }

  renameSession(sessionId: string, title: string): Promise<void> {
    return this.enqueue(async () => {
      const session = this.getSession(sessionId);
      await this.saveSession({ ...session, title, titleSource: 'manual' });
    });
  }

  deleteSession(sessionId: string): Promise<Selection> {
    return this.enqueue(async () => {
      const session = this.getSession(sessionId);
      if (session.turns.at(-1)?.status === 'running') throw new Error('Сначала остановите ответ');

      await rm(this.sessionPath(sessionId), { force: true });
      this.sessions.delete(sessionId);
      this.unsaved.delete(sessionId);
      this.afterSave.delete(sessionId);
      if (this.selection.sessionId === sessionId) {
        this.selection = { projectId: session.projectId, sessionId: this.latestSession(session.projectId)?.id ?? null };
        // A stale selection is recoverable from the remaining session files at startup.
        await this.saveIndex(this.projects, this.selection).catch(this.onCheckpointError);
      }
      return this.selection;
    });
  }

  beginChat(input: StartSessionChat, sharedHistory = false, fullHistory = false): Promise<ChatRequest> {
    return this.enqueue(async () => {
      const session = this.getSession(input.sessionId);
      if (usesProjectTools(input.mode) && !this.getProject(session.projectId).path) {
        throw new Error('Для этого режима откройте папку проекта');
      }
      if (session.turns.some((turn) => turn.runId === input.runId || turn.status === 'running')) {
        throw new Error('Запуск уже существует');
      }
      const messages: ChatMessage[] = [];
      const providerId = input.providerId ?? PLUSVIBE_PROFILE.id;
      for (const turn of requestHistory(session.turns, providerId, sharedHistory, fullHistory).history) {
        if (turn.answer || turn.status === 'prompt') {
          const attachments = turn.attachments?.filter(file => file.type !== 'text' || !file.localId);
          messages.push({ role: 'user', content: turn.prompt.trim() || attachments?.length ? turn.prompt : '[Вложение недоступно]', attachments });
            if (turn.answer) messages.push({ role: 'assistant', content: turn.answer });
        }
      }
      messages.push({ role: 'user', content: input.prompt, attachments: input.attachments });
      const initial = session.turns.length ? {} : preview(session, input.prompt, input.attachments?.[0]?.name);
      await this.saveSession({
        ...session, ...initial,
        providerId, modelId: input.modelId, updatedAt: new Date().toISOString(),
        turns: [...session.turns, { runId: input.runId, sharedHistory, providerId, modelId: input.modelId, mode: input.mode, prompt: input.prompt,
          attachments: input.attachments, answer: '', status: 'running' }],
      });
      if (initial.title) this.onPreview?.(session.id, initial.title);
      return { sessionId: input.sessionId, runId: input.runId, modelId: input.modelId, messages };
    });
  }

  // Never await the account queue here: it may need to export this same session.
  private readonly afterSave = new Map<string, { runId: string; notify: () => void }>();

  recordEvent(event: ChatEvent, notify?: () => void): Promise<void> {
    return this.enqueue(async () => {
      if (event.type === 'editPreview' || event.type === 'editOutcome' || event.type === 'subagent') return;
      const session = this.sessions.get(event.sessionId);
      const turn = session?.turns.at(-1);
      if (!session || turn?.runId !== event.runId || turn.status !== 'running') return;

      if (event.type === 'usage') {
        turn.usage = { inputTokens: event.inputTokens, outputTokens: event.outputTokens };
        this.scheduleCheckpoint();
        return;
      }
      if (event.type === 'text') {
        turn.answer += event.text;
        this.scheduleCheckpoint();
        return;
      }
      if (event.type === 'activity') {
        (turn.activity ??= []).push(event.activity);
        this.scheduleCheckpoint();
        return;
      }
      turn.status = event.type;
      if (event.type === 'error') turn.error = event.reason;
      if (notify) this.afterSave.set(session.id, { runId: event.runId, notify });
      try {
        await this.saveSession(session);
      } catch (error) {
        this.unsaved.add(session.id);
        this.scheduleCheckpoint();
        throw error;
      }
    });
  }

  private readonly unsaved = new Set<string>();

  interrupt(): Promise<void> {
    return this.enqueue(async () => {
      if (this.retry) clearTimeout(this.retry);
      this.retry = undefined;
      if (this.checkpoint) clearTimeout(this.checkpoint);
      this.checkpoint = undefined;
      await this.flushSessions(true);
    });
  }

  private async flushSessions(interrupt: boolean): Promise<void> {
    const failures: unknown[] = [];
    for (const session of this.sessions.values()) {
      const turn = session.turns.at(-1);
      if (turn?.status !== 'running' && !this.unsaved.has(session.id)) continue;
      if (interrupt && turn?.status === 'running') turn.status = 'interrupted';
      try {
        await this.saveSession(session);
      } catch (error) {
        this.unsaved.add(session.id);
        failures.push(error);
      }
    }
    if (failures.length) throw failures[0];
  }

  private retry?: ReturnType<typeof setTimeout>;
  private retryDelay = 1000;

  private scheduleCheckpoint(): void {
    if (this.checkpoint) return;
    // New activity should never wait for a backed-off retry.
    if (this.retry) clearTimeout(this.retry);
    this.retry = undefined;
    this.checkpoint = setTimeout(() => {
      this.checkpoint = undefined;
      void this.enqueue(async () => {
        try {
          await this.flushSessions(false);
          this.retryDelay = 1000;
        } catch {
          if (!this.checkpoint && !this.retry && this.unsaved.size) {
            this.retry = setTimeout(() => {
              this.retry = undefined;
              if (this.unsaved.size) this.scheduleCheckpoint();
            }, this.retryDelay);
            this.retry.unref();
            this.retryDelay = Math.min(30000, this.retryDelay * 2);
          }
          this.onCheckpointError();
        }
      }).catch(this.onCheckpointError);
    }, 250);
  }

  private async initialize(): Promise<void> {
    await mkdir(this.sessionsDir, { recursive: true });
    try {
      const index = indexSchema.parse(await readJson(this.indexPath));
      this.projects = index.projects;
      this.selection = index.selection;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }

    this.sessions.clear();
    this.skippedSessions = 0;
    for (const name of await readdir(this.sessionsDir)) {
      if (!name.endsWith('.json')) continue;
      let session: Session;
      try {
        session = sessionSchema.parse(await readJson(join(this.sessionsDir, name)));
        // Preserve dedicated 0.6.4 sessions on disk without exposing them to chat or sync.
        if (session.artifactChat) continue;
        const first = session.turns[0];
        if (first) Object.assign(session, preview(session, first.prompt, first.attachments?.[0]?.name));
        if (`${session.id}.json` !== name || !this.projects.some((project) => project.id === session.projectId)) throw new Error('Сессия недоступна');
      } catch {
        this.skippedSessions++;
        continue;
      }
      const turn = session.turns.at(-1);
      if (turn?.status === 'running') {
        turn.status = 'interrupted';
        await this.saveSession(session);
      } else {
        this.sessions.set(session.id, session);
      }
    }

    const projectId = this.projects.some((project) => !project.hidden && project.id === this.selection.projectId) ? this.selection.projectId : LOCAL_PROJECT_ID;
    const selected = this.selection.sessionId ? this.sessions.get(this.selection.sessionId) : undefined;
    this.selection = { projectId, sessionId: selected?.projectId === projectId ? selected.id : this.latestSession(projectId)?.id ?? null };
    this.initialized = true;
  }

  private getProject(id: string): Project {
    const project = this.projects.find((item) => item.id === id);
    if (!project || project.hidden) throw new Error('Проект не найден');
    return project;
  }

  private getSession(id: string): Session {
    const session = this.sessions.get(id);
    if (!session) throw new MissingSessionError('Сессия не найдена');
    return session;
  }

  private latestSession(projectId: string): Session | undefined {
    return [...this.sessions.values()].filter((session) => session.projectId === projectId)
      .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))[0];
  }

  private sessionPath(id: string): string {
    return join(this.sessionsDir, `${id}.json`);
  }

  private async saveSession(session: Session): Promise<void> {
    await writeJson(this.sessionPath(session.id), session);
    this.unsaved.delete(session.id);
    this.sessions.set(session.id, session);
    const deferred = this.afterSave.get(session.id);
    if (deferred) {
      this.afterSave.delete(session.id);
      if (session.turns.at(-1)?.runId === deferred.runId) queueMicrotask(deferred.notify);
    }
  }

  private async saveIndex(projects: Project[], selection: Selection): Promise<void> {
    await writeJson(this.indexPath, { projects, selection });
    this.projects = projects;
    this.selection = selection;
  }

  private enqueue<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      if (!this.initialized) await this.initialize();
      return operation();
    });
    this.pending = result.then(() => {}, () => {});
    return result;
  }
}
