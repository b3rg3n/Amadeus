import { useEffect, useRef, useState } from 'react';
import type { ChatEvent, RunIdentity } from '../../shared/chat';
import type { ChatMode } from '../../shared/chat-mode';
import type { Selection, Session, Workspace } from '../../shared/workspace';

export function useWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState(false);
  const [runningId, setRunningId] = useState<string>();
  const [stopping, setStopping] = useState(false);
  const active = useRef<{ ids: RunIdentity; started: Promise<void> } | undefined>(undefined);

  function updateSession(id: string, update: (session: Session) => Session) {
    setWorkspace((current) => current && {
      ...current, sessions: current.sessions.map((session) => session.id === id ? update(session) : session),
    });
  }

  function acceptEvent(event: ChatEvent) {
    const run = active.current;
    if (!run || event.sessionId !== run.ids.sessionId || event.runId !== run.ids.runId || event.type === 'usage') return;
    if (event.type !== 'text') {
      active.current = undefined;
      setRunningId(undefined);
      setStopping(false);
    }
    updateSession(event.sessionId, (session) => ({ ...session, turns: session.turns.map((turn) => {
      if (turn.runId !== event.runId) return turn;
      if (event.type === 'text') return { ...turn, answer: turn.answer + event.text };
      return { ...turn, status: event.type, error: event.type === 'error' ? event.reason : undefined };
    }) }));
  }

  useEffect(() => {
    const unsubscribeChat = window.amadeus.onChatEvent(acceptEvent);
    const unsubscribeHistory = window.amadeus.onHistoryError(() => setHistoryError(true));
    return () => { unsubscribeChat(); unsubscribeHistory(); };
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

  function renameSession(sessionId: string, title: string) {
    return perform(async () => {
      await window.amadeus.renameSession(sessionId, title);
      updateSession(sessionId, (session) => ({ ...session, title }));
    }, 'Не удалось переименовать сессию.');
  }

  function deleteSession(sessionId: string) {
    return perform(async () => {
      const selection = await window.amadeus.deleteSession(sessionId);
      setWorkspace((current) => current && {
        ...current, selection, sessions: current.sessions.filter((session) => session.id !== sessionId),
      });
    }, 'Не удалось удалить сессию.');
  }

  function send(sessionId: string, providerId: string, modelId: string, prompt: string, mode: ChatMode): boolean {
    if (active.current || !modelId || !prompt.trim()) return false;
    const ids = { sessionId, runId: crypto.randomUUID() };
    const started = window.amadeus.startChat({ ...ids, providerId, modelId, prompt, mode });
    active.current = { ids, started };
    setRunningId(sessionId);
    setError('');
    updateSession(sessionId, (session) => ({
      ...session, providerId, modelId, updatedAt: new Date().toISOString(),
      turns: [...session.turns, { runId: ids.runId, providerId, mode, prompt, answer: '', status: 'running' }],
    }));
    void started.catch(() => acceptEvent({ ...ids, type: 'error', reason: 'unavailable' }));
    return true;
  }

  function stop() {
    const run = active.current;
    if (!run || stopping) return;
    setStopping(true);
    void run.started.then(() => window.amadeus.stopChat(run.ids)).catch(() => {
      if (active.current !== run) return;
      setStopping(false);
      setError('Не удалось остановить ответ. Попробуйте снова.');
    });
  }

  return { workspace, busy, error, clearError: () => setError(''), historyError, runningId, stopping, load, select, openProject, createSession, renameSession, deleteSession, send, stop };
}
