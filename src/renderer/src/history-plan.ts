import type { Session } from '../../shared/workspace';
import type { HistoryFact } from '../../shared/account';

export function historyPlan(chats: Session[], tracked: Record<string, string>) {
  const batches: string[][] = [];
  let count = 0, skipped = 0, tokens = 0;
  for (const chat of chats) {
    const last = chat.turns.findIndex(t => t.runId === tracked[chat.id]);
    if (last < 0) continue;
    for (const turn of chat.turns.slice(0, last + 1)) {
      const text = turn.prompt.trim();
      if (turn.status !== 'done' || !text) continue;
      const size = JSON.stringify(text).length;
      if (text.length > 4096 || size > 5998) { skipped++; continue; }
      const batch = batches.at(-1);
      if (!batch || batch.length >= 40 || JSON.stringify(batch).length + size + 1 > 6000) batches.push([text]);
      else batch.push(text);
      count++;
      tokens += Math.ceil(size / 3);
    }
  }
  return { batches, count, skipped, tokens: tokens + batches.length * 200 };
}

export function selectAllFacts(items: HistoryFact[], selected: number[]) {
  const chosen = new Map(selected.map(i => [items[i].key.toLowerCase(), i]));
  items.forEach(({ key }, i) => {
    if (!chosen.has(key.toLowerCase())) chosen.set(key.toLowerCase(), i);
  });
  return [...chosen.values()];
}

export function mergeFacts(items: HistoryFact[]) {
  const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const seen = new Set<string>();
  return items.filter(({ key, value }) => {
    const id = JSON.stringify([normalize(key), normalize(value)]);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
