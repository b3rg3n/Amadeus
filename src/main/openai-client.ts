import { GO_CHAT, GO_CLIENT } from './opencode-endpoint';
import OpenAI, { APIConnectionError, APIConnectionTimeoutError, APIError } from 'openai';
import type { ProviderError } from '../shared/provider-errors';

export function createOpenAIClient(baseURL: string, apiKey: string | null, timeout: number, fetchRequest = globalThis.fetch, sessionId?: string) {
  const origin = new URL(baseURL).origin;
  return new OpenAI({
    apiKey: apiKey ?? 'unused',
    baseURL,
    organization: null,
    project: null,
    adminAPIKey: null,
    timeout,
    maxRetries: 0,
    logLevel: 'off',
    fetch: (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.origin !== origin) throw new Error('Адрес запроса не совпадает с профилем');
      // Only this profile's credentials may leave the process, including when SDK environment defaults are set.
      const headers = new Headers({ Accept: 'application/json' });
      if (baseURL === GO_CHAT) {
        headers.set('User-Agent', GO_CLIENT);
        if (sessionId) headers.set('x-opencode-session', sessionId);
        else if (options?.body) throw new Error('OpenCode Go requires a coding session');
      }
      if (options?.body) headers.set('Content-Type', 'application/json');
      if (apiKey !== null) headers.set('Authorization', `Bearer ${apiKey}`);
      return fetchRequest(input, { ...options, headers, redirect: 'error' });
    },
  });
}

// Inspect only error fields. Never forward provider messages, headers or request data.
export function classifyResponse(status?: number, body?: unknown): ProviderError {
  if (status === 401) return 'unauthorized';
  if (status === 402) return 'balance';
  const fields: string[] = [];
  function collect(value: unknown, depth = 0) {
    if (typeof value === 'string') fields.push(value.slice(0, 1024));
    else if (depth < 3 && value && typeof value === 'object') {
      const data = value as Record<string, unknown>;
      for (const key of ['code', 'type', 'message', 'error', 'detail']) collect(data[key], depth + 1);
    }
  }
  collect(body);
  const hint = fields.join(' ').toLowerCase().replace(/[_-]/g, ' ');
  if (/insufficient (funds|balance|credits)|not enough credits|balance (is )?too low|payment required|недостаточно (средств|денег)/.test(hint)) return 'balance';
  if (/insufficient quota|quota (exceeded|exhausted)|exceeded your current quota|billing hard limit|исчерпана квота/.test(hint)) return 'quota';
  if (status === 403) return 'forbidden';
  if (/context length exceeded|maximum context length|context window (exceeded|overflow)|context overflow|prompt (is )?too long|превышен размер контекста/.test(hint)) return 'context-limit';
  if (/unsupported (param|value)|unknown parameter|unrecognized request argument|does not support|not supported with this model/.test(hint)) return 'unsupported-parameters';
  if (/model not found|model not loaded|no models loaded/.test(hint)) return 'not-found';
  if (/invalid api key|invalid authentication/.test(hint)) return 'unauthorized';
  if (/overloaded/.test(hint)) return 'overloaded';
  if (/rate limit/.test(hint)) return 'rate-limited';
  switch (status) {
    case 400: return 'invalid-request';
    case 404: return 'not-found';
    case 408: case 504: return 'timeout';
    case 413: return 'payload-too-large';
    case 422: return 'unsupported-parameters';
    case 429: return 'rate-limited';
    case 502: return 'gateway';
    case 529: return 'overloaded';
    default: return 'unavailable';
  }
}

export class GenerationStopped extends Error {
  constructor(readonly reason: 'incomplete-stream' | 'output-limit' | 'content-filter') { super(reason); }
}

export function classifyProviderError(error: unknown): ProviderError {
  if (error instanceof GenerationStopped) return error.reason;
  if (error instanceof APIConnectionTimeoutError || (error instanceof Error && error.name === 'TimeoutError')) return 'timeout';
  if (error instanceof TypeError && error.message === 'terminated') return 'incomplete-stream';
  if (error instanceof APIConnectionError) return 'network';
  if (error instanceof APIError) return classifyResponse(error.status, error.error ?? error.message);
  return 'unavailable';
}
