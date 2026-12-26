import type { SearchEngine } from '../../shared/search-settings';
import type { ChatCompletionTool } from 'openai/resources/chat/completions';

export interface ExternalSearch {
  readonly kind: 'external';
  readonly maxQueryLength?: number;
  readonly name: string;
  execute(query: string, signal: AbortSignal, maxResults?: number): Promise<
    | { query: string; results: { title: string; url: string; snippet: string }[] }
    | { error: string }
  >;
}

// Only offered on the first round. The server must enforce the requested budget per request.
export interface ServerSearch {
  readonly kind: 'server';
  configure(tools: ChatCompletionTool[], limits?: import('../../shared/search-settings').SearchLimits): {
    tools: ChatCompletionTool[];
    max_tool_calls?: number;
    stream_options?: { include_usage: true; include_server_tool_events?: boolean };
  };
  searchEvent?(chunk: unknown): string | undefined;
}

export type SearchStrategy = false | ExternalSearch | ServerSearch;

export function selectSearch(engine: SearchEngine | undefined, tools: boolean | undefined,
  provider: { search(confirmed: boolean): SearchStrategy }, external: Record<Exclude<SearchEngine, 'provider'>, ExternalSearch>): SearchStrategy {
  if (!engine || tools === false) return false;
  if (engine === 'provider') return provider.search(tools === true);
  return external[engine] ?? false;
}
