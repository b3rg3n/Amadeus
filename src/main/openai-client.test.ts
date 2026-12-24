import { plusVibeGeneration } from './providers/generation';
import { PLUSVIBE_PROFILE as fixtureProfile } from '../shared/plusvibe';
import { it, expect, vi } from 'vitest';
import { APIConnectionTimeoutError } from 'openai';
import { classifyProviderError, classifyResponse } from './openai-client';
import { ChatRunner } from './chat-runner';
import { streamOpenAIChat } from './openai-chat';
import type { ChatEvent } from '../shared/chat';

it.each([
  [400, 'context_length_exceeded', 'context-limit'],
  [400, 'unsupported_parameter', 'unsupported-parameters'],
  [400, '', 'invalid-request'], [401, '', 'unauthorized'], [402, '', 'balance'],
  [403, '', 'forbidden'], [404, '', 'not-found'], [408, '', 'timeout'],
  [413, '', 'payload-too-large'], [422, '', 'unsupported-parameters'],
  [429, 'insufficient_quota', 'quota'], [429, '', 'rate-limited'],
  [502, '', 'gateway'], [503, '', 'unavailable'], [504, '', 'timeout'], [529, '', 'overloaded'],
] as const)('HTTP %i %s → %s', (status, code, reason) => {
  expect(classifyResponse(status, { error: { code } })).toBe(reason);
});

it('отличает тайм-аут SDK от сетевой ошибки', () => {
  expect(classifyProviderError(new APIConnectionTimeoutError())).toBe('timeout');
});

it.each([false, true])('не передаёт тело ошибки в события, SSE: %s', async sse => {
  const events: ChatEvent[] = [];
  const body = JSON.stringify({ error: { message: 'Maximum context length exceeded: private-data' } });
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(sse
    ? new Response(`data: ${body}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    : new Response(body, { status: 400, headers: { 'content-type': 'application/json' } }));
  const runner = new ChatRunner(e => events.push(e),
    (key, input, signal, _, url, round) => streamOpenAIChat(key, input, signal, fetchRequest, url, round));
  runner.start({ sessionId: 'one', runId: 'two', modelId: 'example', messages: [{ role: 'user', content: 'hello' }] }, fixtureConnection);
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', reason: 'context-limit' }));
  expect(JSON.stringify(events)).not.toContain('private-');
  expect(fetchRequest).toHaveBeenCalledOnce();
});

const fixtureConnection = { baseURL: fixtureProfile.baseURL, generation: plusVibeGeneration, key: 'private-key' };
