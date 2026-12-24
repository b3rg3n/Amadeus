import type { ChatCompletionTool } from 'openai/resources/chat/completions';

export interface GenerationAdapter {
  serverSearch?(tools: ChatCompletionTool[]): {
    tools: ChatCompletionTool[];
    max_tool_calls: number;
    stream_options: { include_usage: true; include_server_tool_events: true };
  };
  warning?(headers: Headers): string | undefined;
  searchEvent?(chunk: unknown): string | undefined;
}

export const plusVibeGeneration: GenerationAdapter = {
  warning(headers) {
    if (/param_dropped:tools(?:[.\s,;]|$)/i.test(headers.get('x-plusvibe-warnings') ?? '')) {
      return 'PlusVibeAPI сообщил, что убрал инструменты из запроса к модели';
    }
  },
};

export const polzaGeneration: GenerationAdapter = {
  serverSearch: tools => ({
    // Server tools extend the OpenAI SDK wire format.
    tools: [...tools, { type: 'polza:web_search', parameters: { max_results: 5, max_uses: 1 } }] as ChatCompletionTool[],
    max_tool_calls: 1,
    stream_options: { include_usage: true, include_server_tool_events: true },
  }),
  searchEvent(chunk) {
    const server = (chunk as { polza?: { event?: string; type?: string; status?: string } }).polza;
    if (server?.type !== 'polza:web_search') return;
    if (server.event === 'tool_call') return 'Поиск в интернете через Polza.ai';
    if (server.event === 'tool_result' && server.status !== 'completed') return 'Поиск Polza.ai не завершён';
  },
};
