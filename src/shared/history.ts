import { PLUSVIBE_PROFILE } from './plusvibe';
import type { Session } from './workspace';

type Turn = Session['turns'][number];

export function turnProvider(turn: Turn) {
  return turn.providerId ?? PLUSVIBE_PROFILE.id;
}

export function historyTurns(turns: Turn[], providerId: string, shared = false) {
  return turns.filter(turn => (shared === true || turnProvider(turn) === providerId) &&
    (turn.answer || turn.status === 'running'));
}
