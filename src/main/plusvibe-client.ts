import OpenAI, { APIConnectionError, APIError } from 'openai';
import type { ChatError } from '../shared/chat';

export function createOpenAIClient(baseURL: string, apiKey: string | null, timeout: number, fetchRequest = globalThis.fetch) {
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
      if (options?.body) headers.set('Content-Type', 'application/json');
      if (apiKey !== null) headers.set('Authorization', `Bearer ${apiKey}`);
      return fetchRequest(input, { ...options, headers, redirect: 'error' });
    },
  });
}

export function plusVibeErrorReason(error: unknown): Exclude<ChatError, 'no-key' | 'agent-limit'> {
  if (error instanceof APIConnectionError) return 'network';
  if (error instanceof APIError) {
    switch (error.status) {
      case 401: return 'unauthorized';
      case 403: return 'forbidden';
      case 429: return 'rate-limited';
    }
  }
  return 'unavailable';
}
