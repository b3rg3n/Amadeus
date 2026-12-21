import { useEffect, useRef, useState } from 'react';
import type { ChatError, ChatEvent, ChatMessage, RunIdentity } from '../../shared/chat';

interface ChatTurn {
  runId: string;
  prompt: string;
  answer: string;
  status: 'running' | 'done' | 'cancelled' | 'error';
  error?: ChatError;
}

export function useChat() {
  const [sessionId] = useState(() => crypto.randomUUID());
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [stopping, setStopping] = useState(false);
  const [stopFailed, setStopFailed] = useState(false);
  const active = useRef<RunIdentity | undefined>(undefined);

  function acceptEvent(event: ChatEvent) {
    if (event.sessionId !== active.current?.sessionId || event.runId !== active.current.runId) return;
    if (event.type === 'usage') return;
    if (event.type !== 'text') {
      active.current = undefined;
      setStopping(false);
      setStopFailed(false);
    }
    setTurns((current) => current.map((turn) => {
      if (turn.runId !== event.runId) return turn;
      if (event.type === 'text') return { ...turn, answer: turn.answer + event.text };
      return { ...turn, status: event.type, error: event.type === 'error' ? event.reason : undefined };
    }));
  }

  useEffect(() => window.amadeus.onChatEvent(acceptEvent), []);

  function send(modelId: string, prompt: string): boolean {
    if (active.current || !modelId || !prompt.trim()) return false;

    const messages: ChatMessage[] = [];
    for (const turn of turns) {
      if (turn.answer) messages.push({ role: 'user', content: turn.prompt }, { role: 'assistant', content: turn.answer });
    }
    messages.push({ role: 'user', content: prompt });

    const ids = { sessionId, runId: crypto.randomUUID() };
    active.current = ids;
    setTurns((current) => [...current, { runId: ids.runId, prompt, answer: '', status: 'running' }]);
    void window.amadeus.startChat({ ...ids, modelId, messages }).catch(() => {
      acceptEvent({ ...ids, type: 'error', reason: 'unavailable' });
    });
    return true;
  }

  function stop() {
    const ids = active.current;
    if (!ids || stopping) return;
    setStopping(true);
    setStopFailed(false);
    void window.amadeus.stopChat(ids).catch(() => {
      if (active.current !== ids) return;
      setStopping(false);
      setStopFailed(true);
    });
  }

  return { turns, running: turns.at(-1)?.status === 'running', stopping, stopFailed, send, stop };
}
