import { z } from 'zod';
import type { ChatActivity } from './chat';

const toolName = z.enum(['list_files', 'read_file', 'search_text', 'move_file', 'delete_file', 'create_directory',
  'create_file', 'propose_edit', 'run_terminal', 'web_fetch', 'search_public_web']);
const engine = z.enum(['Amadeus Search', 'DuckDuckGo', 'PlusVibeAPI']);
const count = z.number().int().nonnegative();
const event = z.object({
  name: toolName, failed: z.boolean(), at: count.max(253402300799999),
  durationMs: count.max(2147483647).nullish(), engine: engine.nullish(), results: count.max(1000).nullish(),
});
export const journalSchema = z.object({
  events: z.array(event).max(256), omitted: count.max(2147483647), inputTokens: count.nullish(), outputTokens: count.nullish(),
});

// Only project known metadata. Never copy activity text, tool details or arguments.
export function summarizeAgent(activity: ChatActivity[], usage?: { inputTokens: number; outputTokens: number }) {
  const events: z.infer<typeof event>[] = [];
  let omitted = 0;
  let totals: typeof usage;
  for (const entry of activity) {
    if (!entry.tool) {
      // The stored turn usage covers only the last model round.
      const round = /^Токены: вход (\d{1,12}), выход (\d{1,12})$/.exec(entry.text);
      if (round) {
        totals ??= { inputTokens: 0, outputTokens: 0 };
        totals.inputTokens += Number(round[1]);
        totals.outputTokens += Number(round[2]);
      }
      continue;
    }
    const tool = entry.tool;
    const search = entry.text.startsWith('search_public_web · ');
    const result = event.safeParse({
      name: entry.text.split(' · ')[0], failed: tool.failed || entry.text.includes(' · Отклонено'),
      at: Date.parse(entry.time), durationMs: tool.durationMs,
      engine: search ? engine.safeParse(tool.engine).data : undefined,
      results: search ? tool.results : undefined,
    });
    if (!result.success || events.length >= 256) { omitted++; continue; }
    events.push(result.data);
  }
  usage = totals ?? usage;
  if (!events.length && !usage && !omitted) return undefined;
  return { events, omitted, inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens };
}
