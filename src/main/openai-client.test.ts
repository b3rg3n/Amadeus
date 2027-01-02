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

it('при повреждении между токенами меняет транспорт только для следующих раундов этой модели и чата', async () => {
  const modes: boolean[] = [];
  const fetchRequest: typeof fetch = async (_, init) => {
    const { stream } = JSON.parse(String(init?.body));
    modes.push(stream);
    if (!stream) return Response.json({ choices: [{ index: 0, message: { content: 'память 🧠' }, finish_reason: 'stop' }] });
    const chunks = ['в �', '�амять'].map((content, i) => 'data: ' + JSON.stringify({
      choices: [{ index: 0, delta: { content }, finish_reason: i ? 'stop' : null }],
    }));
    return new Response([...chunks, 'data: [DONE]', ''].join('\n\n'), { headers: { 'content-type': 'text/event-stream' } });
  };
  async function run(sessionId: string, modelId: string) {
    const events = [];
    for await (const event of streamOpenAIChat(null, {
      sessionId, modelId, runId: 'round', messages: [],
    }, new AbortController().signal, fetchRequest, fixtureProfile.baseURL, { messages: [], tools: [] })) events.push(event);
    return events;
  }
  expect(await run('first', 'one')).toMatchObject([{ text: 'в �' }, { type: 'toolWarning' }, { text: '�амять' }]);
  await run('second', 'one');
  await run('first', 'two');
  expect(await run('first', 'one')).toMatchObject([{ text: 'память 🧠' }]);
  await run('first', 'one');
  expect(modes).toEqual([true, true, true, false, false]);
});

it.each([false, true])('сохраняет кириллицу при разрыве каждого байта, ответ целиком: %s', async wholeResponse => {
  const content = 'В канализацию попадают стиральные порошки 🧼';
  const choice = { index: 0, finish_reason: 'stop', [wholeResponse ? 'message' : 'delta']: { content } };
  const json = JSON.stringify({ choices: [choice], usage: { prompt_tokens: 2, completion_tokens: 7 } });
  const bytes = new TextEncoder().encode(wholeResponse ? json : `data: ${json}\n\ndata: [DONE]\n\n`);
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  }), { headers: { 'content-type': wholeResponse ? 'application/json' : 'text/event-stream' } }));
  const events = [];
  for await (const event of streamOpenAIChat(null, {
    sessionId: 'a', runId: 'b', modelId: 'example', messages: [{ role: 'user', content: 'test' }], options: { wholeResponse },
  }, new AbortController().signal, fetchRequest, fixtureProfile.baseURL)) events.push(event);
  expect(events).toMatchObject([{ type: 'text', text: content }, { type: 'usage', outputTokens: 7 }]);
  expect(fetchRequest).toHaveBeenCalledOnce();
  const body = JSON.parse(String(fetchRequest.mock.calls[0][1]?.body));
  expect(body.stream).toBe(!wholeResponse);
  expect(body).not.toHaveProperty('wholeResponse');
  if (wholeResponse) expect(body).not.toHaveProperty('stream_options');
});
