import type { ChatCompletionTool } from 'openai/resources/chat/completions';

export interface ExternalSearch {
  readonly kind: 'external';
  readonly name: string;
  execute(query: string, signal: AbortSignal): Promise<
    | { query: string; results: { title: string; url: string; snippet: string }[] }
    | { error: string }
  >;
}

// Only offered on the first round. The server must enforce one use per request.
export interface ServerSearch {
  readonly kind: 'server';
  configure(tools: ChatCompletionTool[]): {
    tools: ChatCompletionTool[];
    max_tool_calls?: number;
    stream_options?: { include_usage: true; include_server_tool_events?: boolean };
  };
  searchEvent?(chunk: unknown): string | undefined;
}

export type SearchStrategy = false | ExternalSearch | ServerSearch;
