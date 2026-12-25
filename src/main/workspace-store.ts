import { summarizeAgent } from '../shared/agent-journal';
import { historyTurns } from '../shared/history';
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

type Outcome = import('../shared/account-data').Snapshot['turns'][number]['outcome'];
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
  if (value === 'cancelled' || value === 'interrupted') return { status: value };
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

  exportChat(id: string) {
    return this.enqueue(() => {
      const session = this.getSession(id);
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

  importChat(copy: import('../shared/account-data').Snapshot, pull?: { localId?: string; last?: string }, cacheOwner?: string): Promise<Session> {
    const toCloudAttachments = (items?: import('../shared/account-data').SyncAttachment[]) =>
      items?.length ? items.map(a => ({
        name: a.name, type: 'cloud' as const, mediaId: a.id, kind: a.kind,
        contentType: a.contentType, size: a.size, sha256: a.sha256,
      })) : undefined;
    return this.enqueue(async () => {
      if (pull?.localId) {
        const local = this.getSession(pull.localId);
        if (local.cacheOwner && local.cacheOwner !== cacheOwner) throw new Error("Account changed");
        const done = local.turns;
        if ((local.syncKey ?? local.id) !== copy.syncKey || !pull.last || done.at(-1)?.runId !== pull.last ||
            local.turns.some(t => t.status === 'running') || done.some((t, i) => {
              const other = copy.turns[i];
              return !other || outcomeOf(t) !== (other.outcome ?? undefined) || t.runId !== other.runId || t.prompt !== other.prompt || t.answer !== other.answer ||
                (t.providerId ?? PLUSVIBE_PROFILE.id) !== other.providerId || t.modelId !== (other.modelId ?? undefined);
            })) throw new Error('History mismatch');
        const extra = copy.turns.slice(done.length);
        // Reconcile remote placeholders without discarding downloaded or local files.
        const journals = new Map(copy.turns.map(t => [t.runId, t.journal]));
        const remoteFiles = new Map(copy.turns.map(t => [t.runId, toCloudAttachments(t.attachments) ?? []]));
        const existing = local.turns.map(turn => {
          const remote = remoteFiles.get(turn.runId);
          if (!remote) return turn;
          const kept = turn.attachments?.filter(a => a.type !== 'cloud') ?? [];
          const missing = remote.filter(f => !kept.some(a => a.mediaId === f.mediaId));
          const attachments = [...kept, ...missing];
          return { ...turn, cloudJournal: journals.get(turn.runId) ?? turn.cloudJournal, attachments: attachments.length ? attachments : undefined };
        });
        const ids = new Set(local.turns.map(t => t.runId));
        if (extra.some(t => ids.has(t.runId))) throw new Error('Duplicate run');
        const merged = sessionSchema.parse({ ...local, updatedAt: new Date().toISOString(), turns: [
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
        id: randomUUID(), cacheOwner, syncKey: copy.syncKey, projectId: LOCAL_PROJECT_ID,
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

  artifactChat(id: string, title: string, owner?: string, sourceId?: string, run?: string): Promise<Session> {
    return this.enqueue(async () => {
      const existing = this.sessions.get(id);
      if (existing) {
        if (!existing.artifactChat || existing.cacheOwner !== owner) throw Error('Другой чат');
        return structuredClone(existing);
      }
      const source = sourceId && this.sessions.get(sourceId);
      const turn = source && (!source.cacheOwner || source.cacheOwner === owner) && source.turns.find(t => t.runId === run);
      const session = sessionSchema.parse({ id, artifactChat: true, cacheOwner: owner, projectId: LOCAL_PROJECT_ID,
        title, titleSource: 'manual', providerId: source ? source.providerId : PLUSVIBE_PROFILE.id,
        modelId: source ? source.modelId : '', updatedAt: new Date().toISOString(),
        // Only the initiating exchange, never agent privileges, files or project history.
        turns: turn && turn.status === 'done' ? [{ runId: turn.runId, prompt: turn.prompt, answer: turn.answer,
          providerId: turn.providerId, modelId: turn.modelId, mode: 'chat', status: 'done' }] : [] });
      await this.saveSession(session);
      return structuredClone(session);
    });
  }

  artifactContext(id: string, owner?: string) {
    return this.enqueue(() => {
      const s = this.getSession(id);
      if (s.artifactChat && s.cacheOwner !== owner) throw Error('Аккаунт изменился');
      return !!s.artifactChat;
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
      if (this.selection.sessionId === sessionId) {
        this.selection = { projectId: session.projectId, sessionId: this.latestSession(session.projectId)?.id ?? null };
        // A stale selection is recoverable from the remaining session files at startup.
        await this.saveIndex(this.projects, this.selection).catch(this.onCheckpointError);
      }
      return this.selection;
    });
  }

  beginChat(input: StartSessionChat, sharedHistory = false): Promise<ChatRequest> {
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
      for (const turn of historyTurns(session.turns, providerId, sharedHistory)) {
        if (turn.answer) {
          messages.push({ role: 'user', content: turn.prompt.trim() || turn.attachments?.length ? turn.prompt : '[Вложение недоступно]', attachments: turn.attachments }, { role: 'assistant', content: turn.answer });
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

  recordEvent(event: ChatEvent): Promise<void> {
    return this.enqueue(async () => {
      if (event.type === 'editPreview' || event.type === 'editOutcome') return;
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
      await this.saveSession(session);
    });
  }

  interrupt(): Promise<void> {
    if (this.checkpoint) clearTimeout(this.checkpoint);
    this.checkpoint = undefined;
    return this.enqueue(async () => {
      for (const session of this.sessions.values()) {
        const turn = session.turns.at(-1);
        if (turn?.status !== 'running') continue;
        turn.status = 'interrupted';
        await this.saveSession(session);
      }
    });
  }

  private scheduleCheckpoint(): void {
    if (this.checkpoint) return;
    this.checkpoint = setTimeout(() => {
      this.checkpoint = undefined;
      void this.enqueue(async () => {
        for (const session of this.sessions.values()) {
          if (session.turns.at(-1)?.status === 'running') await this.saveSession(session);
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
    if (!session) throw new Error('Сессия не найдена');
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
    this.sessions.set(session.id, session);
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
