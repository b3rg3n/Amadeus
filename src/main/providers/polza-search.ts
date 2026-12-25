import { DEFAULT_SEARCH } from '../../shared/search-settings';
import type { ServerSearch } from './search';
import type { ChatCompletionTool } from 'openai/resources/chat/completions';

export const polzaSearch: ServerSearch = {
  kind: 'server',
  configure: (tools, limits = DEFAULT_SEARCH) => ({
    // Server tools extend the OpenAI SDK wire format.
    tools: [...tools, { type: 'polza:web_search', parameters: { max_results: limits.results, max_uses: limits.queries } }] as ChatCompletionTool[],
    max_tool_calls: limits.queries,
    stream_options: { include_usage: true, include_server_tool_events: true },
  }),
  searchEvent(chunk) {
    const server = (chunk as { polza?: { event?: string; type?: string; status?: string } }).polza;
    if (server?.type !== 'polza:web_search') return;
    if (server.event === 'tool_call') return 'Поиск в интернете через Polza.ai';
    if (server.event === 'tool_result' && server.status !== 'completed') return 'Поиск Polza.ai не завершён';
  },
};
