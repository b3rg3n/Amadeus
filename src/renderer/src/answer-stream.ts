// One buffer per run. Only the visible running turn subscribes to snapshots.
export function createAnswerStream(sessionId: string, runId: string) {
  let answer = '';
  let snapshot = '';
  let cancelPending: (() => void) | undefined;

  function cancelFlush() {
    cancelPending?.();
    cancelPending = undefined;
  }
  const listeners = new Set<() => void>();

  function flush() {
    cancelFlush();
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
      else if (!cancelPending) {
        if (typeof requestAnimationFrame === 'function') {
          const frame = requestAnimationFrame(flush);
          cancelPending = () => cancelAnimationFrame(frame);
        } else {
          const timer = setTimeout(flush, 16);
          cancelPending = () => clearTimeout(timer);
        }
      }
    },
    flush,
    finish() {
      // The final workspace update replaces the live snapshot in one render.
      cancelFlush();
      return answer;
    },
  };
}

export type AnswerStream = ReturnType<typeof createAnswerStream>;
