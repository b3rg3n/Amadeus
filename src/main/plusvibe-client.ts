import OpenAI, { APIConnectionError, APIError } from 'openai';
import type { ChatError } from '../shared/chat';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';

export function createPlusVibeClient(apiKey: string, timeout: number, fetchRequest = globalThis.fetch) {
  return new OpenAI({
    apiKey,
    baseURL: PLUSVIBE_PROFILE.baseURL,
    timeout,
    maxRetries: 0,
    logLevel: 'off',
    fetch: (input, options) => fetchRequest(input, { ...options, redirect: 'error' }),
  });
}

export function plusVibeErrorReason(error: unknown): Exclude<ChatError, 'no-key'> {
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
