import { it, expect } from 'vitest';
import { filterTeamModels } from './team-model-search';

const models = [
  { id: 'claude-sonnet-4', name: 'Claude Sonnet 4' },
  { id: 'gpt-5-codex', name: 'GPT-5 Codex' },
  { id: 'local-llama' }
];

it('фильтрует по имени без учёта регистра', () => {
  expect(filterTeamModels(models, 'sonnet')).toEqual([models[0]]);
  expect(filterTeamModels(models, 'CODEX')).toEqual([models[1]]);
});

it('фильтрует по ID без учёта регистра', () => {
  expect(filterTeamModels(models, 'gpt-5')).toEqual([models[1]]);
  expect(filterTeamModels(models, 'LLAMA')).toEqual([models[2]]);
});

it('фильтрует по имени, даже если запрос не совпадает с ID', () => {
  const options = [
    { id: 'anthropic-opus', name: 'Claude Opus' },
    { id: 'anthropic-4', name: 'Claude Sonnet' }
  ];
  expect(filterTeamModels(options, 'Claude Sonnet')).toEqual([options[1]]);
});

it('обрезает пробелы вокруг запроса', () => {
  expect(filterTeamModels(models, '  claude  ')).toEqual([models[0]]);
});

it('возвращает пустой результат, если совпадений нет', () => {
  expect(filterTeamModels(models, 'unknown-model')).toEqual([]);
});

it('возвращает все модели при пустом запросе', () => {
  expect(filterTeamModels(models, '')).toEqual(models);
  expect(filterTeamModels(models, '   ')).toEqual(models);
});
