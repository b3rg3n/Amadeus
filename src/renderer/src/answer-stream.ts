// One buffer per run. Only the visible running turn subscribes to snapshots.
export function createAnswerStream(sessionId: string, runId: string) {
  let answer = '';
  let snapshot = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (snapshot === answer) return;
    snapshot = answer;
    for (const notify of listeners) notify();
  }

  return {
    sessionId, runId,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    getSnapshot: () => snapshot,
    append(text: string) {
      answer += text;
      if (!snapshot) flush();
      // Re-parsing a growing Markdown document costs more as it gets longer.
      else if (timer === undefined) timer = setTimeout(flush, answer.length > 8000 ? 64 : 32);
    },
    flush,
    finish() {
      // The final workspace update replaces the live snapshot in one render.
      clearTimeout(timer);
      timer = undefined;
      return answer;
    },
  };
}

export type AnswerStream = ReturnType<typeof createAnswerStream>;
