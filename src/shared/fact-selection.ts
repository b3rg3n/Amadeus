export type FactFilter = { selective: boolean; pins: string[] };

const stop = new Set('как что это для мне мой моя мои его она они или про уже еще есть давай если тут так где чем что как кто это при без под над был будет было меня него там все тебя нас вас только тоже этом этом the and for you'.split(' '));
function words(s: string) {
  return new Set((s.toLowerCase().replaceAll('ё', 'е').match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(w => !stop.has(w)));
}

// Keep the full profile for conflict checks. Only budget the outgoing prompt.
export function relevantFacts(context: string, message: string, filter?: FactFilter) {
  if (!context || (!filter?.selective && context.length <= 8192)) return context;
  const pins = new Set(filter?.pins);
  const query = words(message);
  const score = (s: string) => [...words(s)].filter(word => query.has(word)).length;
  const ranked = Object.entries<string>(JSON.parse(context)).map(([key, value]) => ({
    pair: `${JSON.stringify(key)}:${JSON.stringify(value)}`,
    pinned: pins.has(key), relevance: score(key) * 2 + score(value),
  })).filter(row => !filter?.selective || row.pinned || row.relevance > 0)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.relevance - a.relevance);
  let body = '';
  for (const { pair } of ranked) {
    const part = body ? ',' + pair : pair;
    if (body.length + part.length + 2 <= 8192) body += part;
  }
  return body ? `{${body}}` : '';
}
