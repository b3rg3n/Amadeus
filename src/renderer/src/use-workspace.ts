import { createAnswerStream, type AnswerStream } from './answer-stream';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatEvent, RunIdentity, SubagentUpdate } from '../../shared/chat';
import type { Attachment } from '../../shared/attachment';
import type { AutoApproval, ChatMode } from '../../shared/chat-mode';
import type { EditPreview } from '../../shared/edit-preview';
import type { Selection, Session, UpdatePreferences, Workspace } from '../../shared/workspace';

export function useWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState(false);
  const [stream, setStream] = useState<AnswerStream>();
  const [stopping, setStopping] = useState(false);
  const [pendingEdit, setPendingEdit] = useState<(RunIdentity & { preview: EditPreview })>();
  const [editOutcome, setEditOutcome] = useState<Extract<ChatEvent, { type: 'editOutcome' }>>();
  const [subagents, setSubagents] = useState<{ sessionId: string; runId: string; items: SubagentUpdate[] }>();
  const active = useRef<{ ids: RunIdentity; stream: AnswerStream; started: Promise<boolean> } | undefined>(undefined);

  useEffect(() => {
    if (editOutcome?.outcome !== 'applied') return;
    const timer = window.setTimeout(() => {
      setEditOutcome(current => current === editOutcome ? undefined : current);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [editOutcome]);

  function updateSession(id: string, update: (session: Session) => Session) {
    setWorkspace((current) => current && {
      ...current, sessions: current.sessions.map((session) => session.id === id ? update(session) : session),
    });
  }

  function acceptEvent(event: ChatEvent) {
    const run = active.current;
    if (!run || event.sessionId !== run.ids.sessionId || event.runId !== run.ids.runId) return;
    if (event.type === 'usage') {
      const usage = { inputTokens: event.inputTokens, outputTokens: event.outputTokens };
      updateSession(event.sessionId, (session) => ({ ...session,
        turns: session.turns.map((turn) => turn.runId === event.runId ? { ...turn, usage } : turn),
      }));
      return;
    }
    if (event.type === 'editPreview') {
      setPendingEdit({ ...run.ids, preview: event.preview });
      return;
    }
    if (event.type === 'editOutcome') {
      setEditOutcome(event);
      return;
    }
    if (event.type === 'subagent') {
      setSubagents((current) => {
        if (!current || current.sessionId !== event.sessionId || current.runId !== event.runId) {
          return { sessionId: event.sessionId, runId: event.runId, items: [event.subagent] };
        }
        const idx = current.items.findIndex((item) => item.id === event.subagent.id);
        const items = idx === -1
          ? [...current.items, event.subagent]
          : current.items.map((item, i) => (i === idx ? event.subagent : item));
        return { ...current, items };
      });
      return;
    }
    if (event.type === 'text') {
      run.stream.append(event.text);
      return;
    }
    if (event.type === 'activity') run.stream.flush();
    const answer = event.type === 'activity' ? run.stream.getSnapshot() : run.stream.finish();
    if (event.type !== 'activity') {
      active.current = undefined;
      setStream(undefined);
      setStopping(false);
      setPendingEdit(undefined);
      setSubagents(undefined);
    }
    updateSession(event.sessionId, (session) => ({ ...session, turns: session.turns.map((turn) => {
      if (turn.runId !== event.runId) return turn;
      if (event.type === 'activity') return { ...turn, answer, activity: [...(turn.activity ?? []), event.activity] };
      return { ...turn, answer, status: event.type, error: event.type === 'error' ? event.reason : undefined };
    }) }));
  }

  useEffect(() => {
    const unsubscribeChat = window.amadeus.onChatEvent(acceptEvent);
    const unsubscribeHistory = window.amadeus.onHistoryError(() => setHistoryError(true));
    const unsubscribeTitle = window.amadeus.onSessionTitle((id, title) => {
      updateSession(id, (session) => ({ ...session, title }));
    });
    return () => { unsubscribeTitle(); unsubscribeChat(); unsubscribeHistory(); };
  }, []);

  async function perform(operation: () => Promise<void>, errorMessage: string) {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      await operation();
      return true;
    } catch {
      setError(errorMessage);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function load() {
    return perform(async () => setWorkspace(await window.amadeus.loadWorkspace()), 'Не удалось загрузить историю.');
  }

  useEffect(() => { void load(); }, []);

  function select(selection: Selection) {
    return perform(async () => {
      const saved = await window.amadeus.selectWorkspace(selection);
      setWorkspace((current) => current && { ...current, selection: saved });
    }, 'Не удалось переключить сессию.');
  }

  function changeProject(input: import('../../shared/workspace').ProjectChange) {
    return perform(async () => {
      await window.amadeus.changeProject(input);
      setWorkspace(await window.amadeus.loadWorkspace());
    }, 'Не удалось обновить проект.');
  }

  function openProject() {
    return perform(async () => {
      const opened = await window.amadeus.openProject();
      if (!opened) return;
      const { project, selection } = opened;
      setWorkspace((current) => current && {
        ...current, selection,
        projects: current.projects.some((item) => item.id === project.id) ? current.projects : [...current.projects, project],
      });
    }, 'Не удалось открыть папку проекта.');
  }

  async function openCopy(session: Session) {
    setWorkspace(current => current && { ...current, sessions: [
      ...current.sessions.filter(item => item.id !== session.id), session,
    ] });
    return select({ projectId: session.projectId, sessionId: session.id });
  }

  function pull(owner: string, head: { id: string; syncKey: string; revision?: string }, local?: Session, projectId?: string) {
    return perform(async () => {
      const response = await window.amadeus.account({ action: 'data', owner,
        request: { op: 'pull', projectId, revision: head.revision, id: head.id, syncKey: head.syncKey, owner, localId: local?.id } });
      const chat = response.data?.imported;
      if (!chat) {
        setError(response.message || 'Облако недоступно.');
        if (!local) return;
      }
      const target = chat ?? local!;
      if (chat) setWorkspace(w => w && { ...w, sessions: [...w.sessions.filter(s => s.id !== chat.id), chat] });
      const selection = await window.amadeus.selectWorkspace({ projectId: target.projectId, sessionId: target.id });
      setWorkspace(w => w && { ...w, selection });
    }, 'Не удалось открыть чат.');
  }

  function rollback(input: import('../../shared/account').Rollback) {
    if (stream || subagents?.items.length) return;
    return perform(async () => {
      const result = await window.amadeus.account(input);
      const saved = result.data?.imported;
      if (!saved) return setError(result.message || 'Не удалось откатить обсуждение.');
      updateSession(saved.id, () => saved);
      setEditOutcome(undefined);
    }, 'Не удалось откатить обсуждение.');
  }

  function createSession() {
    if (!workspace) return;
    const { projectId } = workspace.selection;
    return perform(async () => {
      const session = await window.amadeus.createSession(projectId);
      setWorkspace((current) => current && { ...current, sessions: [...current.sessions, session] });
      const selection = await window.amadeus.selectWorkspace({ projectId, sessionId: session.id });
      setWorkspace((current) => current && { ...current, selection });
    }, 'Не удалось создать или открыть сессию.');
  }

  function updatePreferences(sessionId: string, providerId: string, changes: UpdatePreferences['changes']) {
    updateSession(sessionId, (session) => ({
      ...session,
      preferences: {
        ...session.preferences,
        [providerId]: { ...session.preferences?.[providerId], ...changes },
      },
    }));
    void window.amadeus.updatePreferences({ sessionId, providerId, changes }).catch(() => setHistoryError(true));
  }

  function renameSession(sessionId: string, title: string, cloud?: import('./session-dialog').CloudTitle) {
    return perform(async () => {
      if (cloud) {
        const result = await window.amadeus.account({ action: 'data', owner: cloud.owner,
          request: { op: 'rename-chat', ...cloud, title } });
        if (!result.data || result.sync?.owner !== cloud.owner) throw new Error();
      }
      await window.amadeus.renameSession(sessionId, title);
      updateSession(sessionId, (session) => ({ ...session, title }));
    }, cloud ? 'Не удалось сохранить оба названия. Закрой окно и сверь название в аккаунте: оно могло измениться.' : 'Не удалось переименовать сессию.');
  }

  function deleteSession(sessionId: string, hide: () => void, cloud?: import('./session-dialog').CloudTitle) {
    return perform(async () => {
      if (cloud) {
        const result = await window.amadeus.account({ action: 'data', owner: cloud.owner,
          request: { op: 'delete-everywhere', id: cloud.id, owner: cloud.owner, revision: cloud.revision } });
        if (!result.data || result.sync?.owner !== cloud.owner) throw new Error();
      }
      const selection = await window.amadeus.deleteSession(sessionId);
      hide();
      setWorkspace((current) => current && {
        ...current, selection, sessions: current.sessions.filter((session) => session.id !== sessionId),
      });
    }, 'Не удалось удалить сессию.');
  }

  async function send(sessionId: string, providerId: string, modelId: string, prompt: string, mode: ChatMode, attachments?: Attachment[], webSearch?: import('../../shared/search-settings').SearchEngine, autoApproval?: AutoApproval, sharedHistory = false, searchLimits?: import('../../shared/search-settings').SearchLimits, computerUse = false, pinnedSkills?: string[]): Promise<boolean> {
    if (active.current || !modelId || !(prompt.trim() || attachments?.length)) return false;
    const previous = workspace?.sessions.find((session) => session.id === sessionId);
    if (!previous) return false;
    const ids = { sessionId, runId: crypto.randomUUID() };
    const started = window.amadeus.startChat({ ...ids, computerUse, providerId, modelId, prompt, mode, attachments, webSearch, searchLimits: webSearch ? searchLimits : undefined, autoApproval, sharedHistory, pinnedSkills: pinnedSkills?.length ? pinnedSkills : undefined });
    const nextStream = createAnswerStream(sessionId, ids.runId);
    active.current = { ids, started, stream: nextStream };
    setStream(nextStream);
    setEditOutcome(undefined);
    setSubagents(undefined);
    setError('');
    updateSession(sessionId, (session) => ({
      ...session, providerId, modelId, updatedAt: new Date().toISOString(),
      turns: [...session.turns, { runId: ids.runId, sharedHistory, providerId, modelId, mode, prompt, attachments, answer: '', status: 'running' }],
    }));
    try {
      if (await started) return true;
      setError('Сообщение не отправлено. Проверь подключение и папку проекта.');
    } catch {
      setError('Не удалось начать чат.');
    }
    if (active.current?.ids === ids) {
      nextStream.finish();
      active.current = undefined;
      setStream(undefined);
      setStopping(false);
      updateSession(sessionId, (session) => ({ ...session, providerId: previous.providerId, modelId: previous.modelId,
        updatedAt: previous.updatedAt, turns: session.turns.filter((turn) => turn.runId !== ids.runId) }));
    }
    return false;
  }

  function stop() {
    const run = active.current;
    if (!run || stopping) return;
    setStopping(true);
    void run.started.then((started) => { if (started) return window.amadeus.stopChat(run.ids); }).catch(() => {
      if (active.current !== run) return;
      setStopping(false);
      setError('Не удалось остановить ответ. Попробуйте снова.');
    });
  }

  const decideEdit = useCallback(async function(edit: RunIdentity & { preview: EditPreview }, decision: 'approve' | 'reject') {
    await window.amadeus.decideEdit({ sessionId: edit.sessionId, runId: edit.runId, proposalId: edit.preview.proposalId, decision });
    setPendingEdit((current) => current?.preview.proposalId === edit.preview.proposalId ? undefined : current);
  }, []);

  const downloadAttachment = useCallback(async function(owner: string, sessionId: string, runId: string, mediaId: string): Promise<string | undefined> {
    try {
      const response = await window.amadeus.account({
        action: 'data', owner,
        request: { op: 'media-download', owner, sessionId, runId, mediaId },
      });
      const updated = response.data?.imported;
      if (!updated) return response.message || 'Не удалось скачать файл.';
      setWorkspace(w => w && { ...w, sessions: w.sessions.map(s => s.id === updated.id ? updated : s) });
      return undefined;
    } catch {
      return 'Ошибка связи с приложением.';
    }
  }, []);

  return { workspace, busy, error, clearError: () => setError(''), historyError, rollback, pull, downloadAttachment, runningId: stream?.sessionId, stream, stopping, pendingEdit, editOutcome, subagents: subagents?.items ?? [], subagentsSessionId: subagents?.sessionId, decideEdit, load, select, openCopy, changeProject, openProject, createSession, updatePreferences, renameSession, deleteSession, send, stop };
}
