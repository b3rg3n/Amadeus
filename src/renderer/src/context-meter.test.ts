import { expect, it } from 'vitest';
import { contextSnapshot } from './context-meter';

const usage = { inputTokens: 200, outputTokens: 12 };
const turn = { runId: 'test', modelId: 'same', prompt: 'abc', answer: 'def', status: 'done' as const, usage };
const local = { ...turn, providerId: 'local', attachments: [{ type: 'text' as const, name: 'a', content: '123' }] };

it('не переносит расход между режимами истории', () => {
  expect(contextSnapshot([local, turn], 'plusvibe', 'same').used).toBe(212);
  expect(contextSnapshot([local, turn], 'plusvibe', 'same', true).used).toBe(5);
  const shared = { ...turn, sharedHistory: true };
  expect(contextSnapshot([local, shared], 'plusvibe', 'same').used).toBe(2);
  expect(contextSnapshot([local, shared], 'plusvibe', 'same', true).used).toBe(212);
});

it('не подставляет расход одноимённой модели другого подключения', () => {
  expect(contextSnapshot([turn, { ...local, sharedHistory: true }], 'plusvibe', 'same', true).usage).toBeUndefined();
  expect(contextSnapshot([turn], 'local', 'same').used).toBe(0);
});
