import type { Session } from './workspace';

export function followingMessages(turns: Session['turns']) {
  let count = 0;
  const result = new Map<string, { user: number; assistant: number }>();
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    const assistant = count;
    if (turn.status !== 'prompt') count++;
    result.set(turn.runId, { user: count++, assistant });
  }
  return result;
}

export function questionOnly(turn: Session['turns'][number]): Session['turns'][number] {
  const { runId, prompt, attachments, modelId, providerId } = turn;
  return { runId, prompt, attachments, modelId, providerId, answer: '', status: 'prompt' };
}
