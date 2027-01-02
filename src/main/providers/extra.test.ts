import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';

it('reads Refuseless limits and capabilities from its authenticated catalog', async () => {
  const [r] = (await fixture())();
  const request = vi.fn(async (_url: unknown, _options?: RequestInit) => Response.json({ data: [{
    id: 'example', vision: false, reasoning_efforts: ['low', 'high'], context_length: 1048576, max_output_tokens: 131072,
  }] }));
  vi.stubGlobal('fetch', request);
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const result = await r.provider.listModels({ baseURL: (await r.row()).baseURL, key: 'fixture' });
  expect(String(request.mock.calls[0][0])).toBe('https://api.refuseless.com/v1/models');
  expect(new Headers(request.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer fixture');
  expect(result).toMatchObject({ ok: true, models: [{ id: 'example', contextWindow: 1048576, maxOutputTokens: 131072,
    capabilities: { vision: false, reasoning: true, tools: true, streaming: true } }] });
});

it('shows available USD separately from account credits and accepts zero without a key budget', async () => {
  const [r] = (await fixture())();
  expect((await r.row()).billing).toBe(true);
  const billing = r.provider.billing!;
  expect(billing.display).toMatchObject({ currency: 'USD', header: 'available' });
  const body = { object: 'credits', unit: 'usd', balance: 42, available: 0, reserved: 42,
    key_limit: null, key_spent: 3.184211, updated_at: 1793836800 };
  const load = (data: unknown) => billing.load('fixture', new AbortController().signal, async (url, options) => {
    expect(String(url)).toBe('https://api.refuseless.com/v1/credits');
    expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer fixture');
    return Response.json(data);
  }, { status: 'unavailable', readings: {} });
  const result = await load(body);
  expect(result).toMatchObject({ status: 'ready', readings: { balance: { value: 42 }, available: { value: 0 },
    spendTotal: { value: 3.184211, updatedAt: 1793836800000 } } });
  expect(result.readings.limit).toBeUndefined();
  expect((await load({ ...body, reserved: 1, key_limit: 2, available: 2 })).readings.limit?.value).toBe(2);
  await expect(load({ ...body, unit: 'rub' })).rejects.toThrow();
});
import { extraConnections } from './extra';
import { streamOpenAIChat } from '../openai-chat';

it('keeps Go keys isolated, filters non-chat models and reports usage separately', async () => {
  const load = await fixture();
  const go = load()[3];
  await go.write({ slot: go.slot, key: 'go-key' });
  const connection = await load()[3].provider.connect();
  expect(connection.key).toBe('go-key');
  expect(JSON.stringify(await go.row())).not.toContain('go-key');
  const meter = { percent: 30, status: 'ok', resetsAt: '2026-11-21T15:00:00.000Z' };
  const fetcher: typeof fetch = async (url, options) => {
    expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer go-key');
    expect(options?.redirect).toBe('error');
    if (String(url) === 'https://opencode.ai/inference/go/v1/usage') {
      return Response.json({ usage: { rolling: meter, weekly: meter, monthly: meter } });
    }
    expect(String(url)).toBe('https://opencode.ai/inference/go/v1/models');
    return Response.json({ data: [{ id: 'embedding', type: 'embedding' }, { id: 'code', type: 'chat',
      capabilities: { tools: { supported: true } }, limit: { context: 90000 } }] });
  };
  vi.stubGlobal('fetch', fetcher);
  onTestFinished(() => { vi.unstubAllGlobals(); });
  expect(await go.provider.listModels(connection)).toMatchObject({ ok: true,
    models: [{ id: 'code', contextWindow: 90000, capabilities: { tools: true } }] });
  const result = await go.provider.billing!.load('go-key', new AbortController().signal, fetcher, { status: 'unavailable', readings: {} });
  expect(result.readings.rolling).toMatchObject({ value: 0.3, resetsAt: Date.parse(meter.resetsAt) });
  expect(result.readings.balance).toBeUndefined();
  await go.write({ slot: go.slot, key: null });
  expect((await load()[3].provider.connect()).key).toBeUndefined();
});

it('streams tool calls with a stable per-chat session only for Go', async () => {
  const go = (await fixture())()[3];
  const { baseURL } = await go.provider.connect();
  const headers: Headers[] = [];
  const fetcher: typeof fetch = async (url, options) => {
    headers.push(new Headers(options?.headers));
    if (headers.length < 4) expect(String(url)).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions');
    const call = { index: 0, type: 'function', id: 'c', function: { name: 'list_files', arguments: '{}' } };
    const chunk = { choices: [{ index: 0, delta: { tool_calls: [call] }, finish_reason: 'tool_calls' }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  };
  for (const sessionId of ['chat-a', 'chat-a', 'chat-b', 'other']) {
    const stream = streamOpenAIChat('fixture', { sessionId, runId: 'run', modelId: 'code', messages: [] },
      new AbortController().signal, fetcher, sessionId === 'other' ? 'https://example.org/v1' : baseURL,
      { messages: [], tools: [{ type: 'function', function: { name: 'list_files' } }] });
    const events = [];
    for await (const event of stream) events.push(event);
    expect(events).toContainEqual(expect.objectContaining({ type: 'toolCalls' }));
  }
  expect(headers.map(h => h.get('x-opencode-session'))).toEqual(['chat-a', 'chat-a', 'chat-b', null]);
  expect(headers[0].get('User-Agent')).toMatch(/^Amadeus\//);
});
import { createOpenAIClient } from '../openai-client';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'amadeus-extra-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  return () => extraConnections(directory, {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async value => Buffer.from(value),
    decryptStringAsync: async value => ({ result: value.toString(), shouldReEncrypt: false }),
  });
}

it('keeps Z.AI endpoints and keys separate across launches and deletion', async () => {
  const load = await fixture();
  const [, api, plan] = load();
  expect(api.provider.id).not.toBe(plan.provider.id);
  await api.write({ slot: api.slot, key: 'metered-key' });
  await plan.write({ slot: plan.slot, key: 'subscription-key' });
  const [, a, b] = load();
  for (const [extra, path, token] of [[a, 'paas', 'metered-key'], [b, 'coding/paas', 'subscription-key']] as const) {
    const connection = await extra.provider.connect();
    expect(JSON.stringify(await extra.row())).not.toContain(token);
    const catalog = await extra.provider.listModels(connection);
    expect(catalog.ok && catalog.models.some(m => m.id === 'glm-5.4' && m.capabilities.tools)).toBe(true);
    const sent: unknown[] = [];
    const client = createOpenAIClient(connection.baseURL, connection.key!, 5000, async (url, options) => {
      sent.push([String(url), new Headers(options?.headers).get('Authorization')]);
      return Response.json({ error: { message: 'quota' } }, { status: 429 });
    });
    await expect(client.chat.completions.create({ model: 'glm-5.4', messages: [{ role: 'user', content: 'test' }] })).rejects.toMatchObject({ status: 429 });
    expect(sent).toEqual([[`https://api.z.ai/api/${path}/v4/chat/completions`, `Bearer ${token}`]]);
  }
  await b.write({ slot: b.slot, key: null });
  expect((await b.row()).storage).toBe('none');
  expect((await a.provider.connect()).key).toBe('metered-key');
});

it('requires a Refuseless HTTPS base URL and a fresh key, independent of LM Studio', async () => {
  const load = await fixture();
  const [r] = load();
  const change = { slot: r.slot, key: 'fixture-key' };
  for (const baseURL of ['https://refuseless.com.example.org', 'http://refuseless.com', 'https://refuseless.com/chat/completions']) {
    await expect(r.write({ ...change, baseURL })).rejects.toThrow();
  }
  await expect(r.write({ ...change, baseURL: 'https://refuseless.com/example/' })).rejects.toThrow();
  await r.write(change);
  const connection = await load()[0].provider.connect();
  expect(connection).toMatchObject({ baseURL: 'https://api.refuseless.com/v1', key: change.key });
  const client = createOpenAIClient(connection.baseURL, connection.key!, 5000, async (url, options) => {
    expect(String(url)).toBe('https://api.refuseless.com/v1/chat/completions');
    expect(new Headers(options?.headers).get('Authorization')).toBe(`Bearer ${change.key}`);
    return Response.json({ id: 'mock-response' });
  });
  const result = await client.chat.completions.create({ model: 'glm-5.3-abliterated', messages: [{ role: 'user', content: 'test' }] });
  expect(result.id).toBe('mock-response');
  await r.write({ slot: r.slot, key: null });
  await expect(r.provider.connect()).rejects.toThrow();
});

it('restores each extra key into its own encrypted store only with confirmation', async () => {
  const load = await fixture();
  for (const item of load()) {
    expect(await item.restore(`fixture-${item.slot}`, async replace => !replace)).toBe(true);
  }
  for (const item of load()) expect((await item.provider.connect()).key).toBe(`fixture-${item.slot}`);
});
