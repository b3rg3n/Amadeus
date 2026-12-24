import { expect, it, vi } from 'vitest';
import { listOpenAIModels, listPlusVibeModels } from './plusvibe-models';
import { listLMStudioModels } from './lm-studio-models';
import { allowsProjectTools } from '../shared/plusvibe';

const key = 'fake-key-for-local-tests';

it('отличает явную поддержку инструментов от отказа и неизвестных возможностей', async () => {
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(json({ object: 'list', data: [
    { id: 'yes', context_length: 128000, supported_parameters: ['tools'] },
    { id: 'no', capabilities: { tool_calling: false } },
    { id: 'unknown' },
  ] }));
  await expect(listOpenAIModels('http://127.0.0.1:1234/v1', null, false, fetchRequest)).resolves.toEqual({
    ok: true, modelIds: ['no', 'unknown', 'yes'], contextLimits: { yes: 128000 }, toolCalling: { supported: ['yes'], unsupported: ['no'] },
  });
});

it('использует публичный каталог PlusVibe без ключа и сопоставляет точные адреса вариантов', async () => {
  const fetchRequest = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(json({ object: 'list', data: [
      { id: 'vendor/model:yellow', type: 'chat' }, { id: 'vendor/missing', type: 'chat' },
    ] }))
    .mockResolvedValueOnce(json([{ model: 'model', apiModel: 'vendor/model', caps: { toolCalling: true }, variants: [{ pinAs: 'vendor/model:yellow', maxContext: 64000 }] }]));
  await expect(listPlusVibeModels(key, fetchRequest, true)).resolves.toEqual({
    ok: true, modelIds: ['vendor/missing', 'vendor/model:yellow'], contextLimits: { 'vendor/model:yellow': 64000 }, toolCalling: { supported: ['vendor/model:yellow'], unsupported: [] },
  });
  expect(String(fetchRequest.mock.calls[1][0])).toBe('https://plusvibeapi.ru/api/catalog');
  expect(new Headers(fetchRequest.mock.calls[1][1]?.headers).has('Authorization')).toBe(false);
});

it('использует стандартный каталог совместимого API и не отправляет ключ в режиме без авторизации', async () => {
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(json({ object: 'list', data: [{ id: 'local-model' }] }));
  await expect(listOpenAIModels('http://127.0.0.1:32456/v1', null, false, fetchRequest)).resolves.toEqual({ ok: true, modelIds: ['local-model'] });
  const [url, init] = fetchRequest.mock.calls[0];
  expect(String(url)).toBe('http://127.0.0.1:32456/v1/models');
  expect(new Headers(init?.headers).has('Authorization')).toBe(false);
});

function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

it('LM Studio получает только метаданные и предлагает исключительно загруженные чат-модели', async () => {
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(json({ models: [
    { type: 'llm', key: 'downloaded', loaded_instances: [] },
    { type: 'embedding', loaded_instances: [{ id: 'embedding' }] },
    { type: 'llm', key: 'model', loaded_instances: [{ id: 'loaded-instance', config: { context_length: 8192 } }] },
  ] }));
  await expect(listLMStudioModels('http://127.0.0.1:1234/v1', null, fetchRequest)).resolves.toEqual({ ok: true, modelIds: ['loaded-instance'], contextLimits: { 'loaded-instance': 8192 } });
  expect(fetchRequest).toHaveBeenCalledOnce();
  const [url, init] = fetchRequest.mock.calls[0];
  expect(String(url)).toBe('http://127.0.0.1:1234/api/v1/models');
  expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  expect(init?.body).toBeUndefined();
});

it('LM Studio связывает поддержку инструментов с загруженными экземплярами', async () => {
  const models = [
    { trained_for_tool_use: true }, undefined, { trained_for_tool_use: false }, { tool_calling: false },
  ].map((capabilities, i) => ({ type: 'llm', capabilities, loaded_instances: [{ id: `instance-${i}` }] }));
  const result = await listLMStudioModels('http://127.0.0.1:1234/v1', null, async () => json({ models }));
  if (!result.ok) throw new Error(result.reason);
  expect(result.toolCalling).toEqual({ supported: ['instance-0'], untrained: ['instance-2'], unsupported: ['instance-3'] });
  expect(result.modelIds.map(id => allowsProjectTools(result.toolCalling, id, true))).toEqual([true, true, true, false]);
  expect(result.modelIds.map(id => allowsProjectTools(result.toolCalling, id, false))).toEqual([true, false, false, false]);
});

it('LM Studio не обращается к внешнему адресу и не требует генерации при пустом списке', async () => {
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(json({ models: [] }));
  await expect(listLMStudioModels('https://example.test/v1', null, fetchRequest)).resolves.toEqual({ ok: false, reason: 'unavailable' });
  expect(fetchRequest).not.toHaveBeenCalled();
  await expect(listLMStudioModels('http://127.0.0.1:1234/v1', null, fetchRequest)).resolves.toEqual({ ok: true, modelIds: [] });
  expect(fetchRequest).toHaveBeenCalledOnce();
});

it('запрашивает каталог с ключом и возвращает только уникальные модели для чата', async () => {
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(json({
    object: 'list',
    data: [
      { id: 'fixture/zeta', type: 'chat' },
      { id: 'fixture/embedding', type: 'embedding' },
      { id: 'fixture/alpha', type: 'chat' },
      { id: 'fixture/alpha:yellow', type: 'chat' },
      { id: 'fixture/zeta', type: 'chat' },
    ],
  }));
  await expect(listPlusVibeModels(key, fetchRequest)).resolves.toEqual({
    ok: true, modelIds: ['fixture/alpha', 'fixture/alpha:yellow', 'fixture/zeta'],
  });

  expect(fetchRequest).toHaveBeenCalledOnce();
  const [url, init] = fetchRequest.mock.calls[0];
  expect(String(url)).toBe('https://plusvibeapi.ru/v1/models?variants=1');
  expect(init?.method).toBe('GET');
  expect(init?.redirect).toBe('error');
  expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${key}`);
});

it('не отправляет запрос без ключа', async () => {
  const fetchRequest = vi.fn<typeof fetch>();
  await expect(listPlusVibeModels(undefined, fetchRequest)).resolves.toEqual({ ok: false, reason: 'no-key' });
  expect(fetchRequest).not.toHaveBeenCalled();
});

it.each([
  [401, 'unauthorized'], [403, 'forbidden'], [429, 'rate-limited'], [500, 'unavailable'],
])('преобразует HTTP %s в безопасный статус и позволяет повторить запрос', async (status, reason) => {
  const fetchRequest = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(json({ error: { message: key } }, status))
    .mockResolvedValueOnce(json({ object: 'list', data: [] }));
  await expect(listPlusVibeModels(key, fetchRequest)).resolves.toEqual({ ok: false, reason });
  expect(fetchRequest).toHaveBeenCalledOnce();
  await expect(listPlusVibeModels(key, fetchRequest)).resolves.toEqual({ ok: true, modelIds: [] });
});

it('отличает отсутствие сети от неожиданного ответа провайдера', async () => {
  const fetchRequest = vi.fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError('fetch failed'))
    .mockResolvedValueOnce(json({ data: 'unexpected' }));
  await expect(listPlusVibeModels(key, fetchRequest)).resolves.toEqual({ ok: false, reason: 'network' });
  await expect(listPlusVibeModels(key, fetchRequest)).resolves.toEqual({ ok: false, reason: 'unavailable' });
});

it('Polza.ai: использует отдельный адрес и показывает только чат-модели', async () => {
  const { POLZA_PROFILE } = await import('../shared/compatible-provider');
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(json({ object: 'list', data: [
    { id: 'vendor/chat', type: 'chat', supported_parameters: ['tools'] },
    { id: 'vendor/image', type: 'image' },
  ] }));
  await expect(listOpenAIModels(POLZA_PROFILE.baseURL, key, false, fetchRequest)).resolves.toEqual({
    ok: true, modelIds: ['vendor/chat'], toolCalling: { supported: ['vendor/chat'], unsupported: [] },
  });
  const [url, options] = fetchRequest.mock.calls[0];
  expect(String(url)).toBe('https://polza.ai/api/v1/models');
  expect(new Headers(options?.headers).get('Authorization')).toBe(`Bearer ${key}`);
});
