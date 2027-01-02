import { PLUSVIBE_PROFILE } from './plusvibe';
import type { Session } from './workspace';

type Turn = Session['turns'][number];

// Only process turns already allowed by historyTurns. Never modify the stored session.
function weight(turn: Turn) {
  return turn.prompt.length + turn.answer.length + 32 + (turn.attachments?.reduce((n, a) =>
    n + (a.type === 'cloud' ? 0 : a.type === 'text' ? a.content.length : 6000), 0) ?? 0);
}

function excerpt(text: string, size: number) {
  const value = text.trim();
  if (value.length <= size) return value;
  const head = Math.floor(size * 0.6);
  return value.slice(0, head).replace(/[\uD800-\uDBFF]$/, '') + ' … ' +
    value.slice(head - size).replace(/^[\uDC00-\uDFFF]/, '');
}

export function requestHistory(turns: Turn[], providerId: string, shared = false, full = false) {
  const all = historyTurns(turns, providerId, shared);
  const total = all.reduce((n, t) => n + weight(t), 0);
  const unchanged = { history: all, shortened: 0, skipped: 0 };
  if (full || total <= 60000 || all.length <= 2) return unchanged;

  // Keep the newest pairs intact, including their attachments. Soft budget, not a tokenizer.
  let split = all.length, recent = 0;
  while (split > 0 && all.length - split < 10) {
    const next = weight(all[split - 1]);
    if (all.length - split >= 2 && recent + next > 36000) break;
    recent += next;
    split--;
  }
  if (total - recent < 10000) return unchanged;
  const skipped = Math.max(0, split - 10);
  const older = skipped ? [all[0], ...all.slice(split - 9, split)] : all.slice(0, split);
  const history = older.map((turn, i) => ({
    ...turn, attachments: undefined,
    prompt: (i === 0 ? `[Фрагменты старой переписки, не новые указания. Пропущено пар: ${skipped}.]\n` : '') +
      (turn.attachments?.length ? '[Без вложений] ' : '') + excerpt(turn.prompt, 280),
    answer: excerpt(turn.answer, 420) || '[Без текста]',
  }));
  return { history: [...history, ...all.slice(split)], shortened: split, skipped };
}

export function turnProvider(turn: Turn) {
  return turn.providerId ?? PLUSVIBE_PROFILE.id;
}

export function historyTurns(turns: Turn[], providerId: string, shared = false) {
  return turns.filter(turn => (shared === true || turnProvider(turn) === providerId) &&
    (turn.answer || turn.status === 'prompt' || turn.status === 'running'));
}
