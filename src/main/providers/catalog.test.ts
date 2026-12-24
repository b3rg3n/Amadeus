import { expect, it } from 'vitest';
import { listOpenAIModels, listPlusVibeModels } from '../plusvibe-models';
import { listLMStudioModels } from '../lm-studio-models';

const url = 'https://proxy.invalid/v1';

it('выбирает правила по адаптеру, а не адресу', async () => {
  const fetchCatalog = async () => Response.json({ object: 'list', data: [
    { id: 'a', type: 'chat' }, { id: 'b', type: 'image' },
  ] });
  expect(await listOpenAIModels(url, null, 'polza', fetchCatalog)).toMatchObject({ ok: true, models: [{ id: 'a' }] });
  expect(await listOpenAIModels(url, null, 'compatible', fetchCatalog)).toMatchObject({ ok: true, models: [{ id: 'a' }, { id: 'b' }] });
});

it('читает лимиты и возможности, не подменяя неизвестное запретом', async () => {
  const result = await listOpenAIModels(url, null, 'polza', async () => Response.json({ object: 'list', data: [{
    id: 'm', name: 'Model', type: 'chat', context_length: 8000,
    top_provider: { max_completion_tokens: 128 }, architecture: { input_modalities: ['image', 'text'] },
    supported_parameters: ['tools', 'reasoning'], capabilities: { streaming: true, web_search: false },
  }, { id: 'm', type: 'chat', capabilities: { tools: false } }, { id: 'x', type: 'chat', capabilities: { streaming: 'bad' } }] }));
  if (!result.ok) throw Error(result.reason);
  expect(result.models[0]).toEqual({ id: 'm', name: 'Model', contextWindow: 8000, maxOutputTokens: 128,
    capabilities: { vision: true, tools: false, reasoning: true, streaming: true, webSearch: false } });
  expect(result.models[1].capabilities.streaming).toBeUndefined();
  expect(result.models[1].capabilities.webSearch).toBeUndefined();
});

it('сохраняет порядок экземпляров LM Studio и их собственные размеры контекста', async () => {
  const result = await listLMStudioModels('http://localhost:1234/v1', null, async () => Response.json({ models: [{
    type: 'llm', display_name: 'Gemma', capabilities: { vision: true, reasoning: false },
    loaded_instances: [{ id: 'z', config: { context_length: 8192 } }, { id: 'a', config: { context_length: 4096 } }],
  }] }));
  expect(result).toMatchObject({ ok: true, models: [
    { id: 'z', name: 'Gemma', contextWindow: 8192, capabilities: { vision: true, reasoning: false } },
    { id: 'a', contextWindow: 4096 },
  ] });
});

it('не заменяет запрет из основного каталога данными публичного', async () => {
  const result = await listPlusVibeModels('fixture', async input => String(input).endsWith('/api/catalog')
    ? Response.json([{ model: 'm', caps: { toolCalling: true, vision: true, contextWindow: 512 } }])
    : Response.json({ object: 'list', data: [{ id: 'm', type: 'chat', capabilities: { tools: false } }] }), true);
  expect(result).toMatchObject({ ok: true, models: [{ id: 'm', contextWindow: 512, capabilities: { tools: false, vision: true } }] });
});
