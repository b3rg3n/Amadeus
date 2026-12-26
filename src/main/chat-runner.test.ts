import { plusVibeGeneration } from './providers/generation';
import { PLUSVIBE_PROFILE as fixtureProfile } from '../shared/plusvibe';
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { ChatEvent, ChatRequest } from '../shared/chat';
import { attachmentsSchema, decodeAttachment } from '../shared/attachment';
import { ChatRunner } from './chat-runner';
import { streamOpenAIChat, toCompletionMessage } from './openai-chat';

function request(): ChatRequest {
  return {
    sessionId: randomUUID(), runId: randomUUID(), modelId: 'fixture/chat',
    messages: [{ role: 'user', content: 'Привет' }],
  };
}

it('передаёт Markdown, JSON и PDF вместе и принимает больше четырёх вложений', () => {
  const markdown = `# Документ\n${'a'.repeat(130 * 1024)}`;
  const json = '{"status":"ready"}';
  const pdf = Buffer.from('%PDF-1.7\n');
  const binary = Buffer.from([0, 1, 2]);
  const files = [
    ['readme.md', Buffer.from(markdown)], ['data.json', Buffer.from(json)], ['report.pdf', pdf],
    ['notes.txt', Buffer.from('notes')], ['fixture.bin', binary],
  ] as const;
  const attachments = attachmentsSchema.parse(files.map(([name, bytes]) => decodeAttachment(name, bytes, () => bytes.toString('base64'))));
  expect(toCompletionMessage({ role: 'user', content: '', attachments })).toEqual({ role: 'user', content: [
    { type: 'text', text: `Файл "readme.md":\n${markdown}\n\nФайл "data.json":\n${json}` },
    { type: 'file', file: { filename: 'report.pdf', file_data: `data:application/pdf;base64,${pdf.toString('base64')}` } },
    { type: 'text', text: 'Файл "notes.txt":\nnotes' },
    { type: 'file', file: { filename: 'fixture.bin', file_data: 'data:application/octet-stream;base64,AAEC' } },
  ] });
});

it('передаёт текстовые вложения строкой и бинарные вложения в частях сообщения', () => {
  const text = { name: 'notes.txt', type: 'text', content: 'Заметки' } as const;
  expect(toCompletionMessage({ role: 'user', content: '', attachments: [text] })).toEqual({
    role: 'user', content: 'Файл "notes.txt":\nЗаметки',
  });
  expect(toCompletionMessage({ role: 'user', content: 'Сравни', attachments: [
    text, { name: 'screen.png', type: 'image/png', content: 'aW1n' },
    { name: 'report.pdf', type: 'application/pdf', content: 'cGRm' },
  ] })).toEqual({ role: 'user', content: [
    { type: 'text', text: 'Сравни\n\nФайл "notes.txt":\nЗаметки' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,aW1n' } },
    { type: 'file', file: { filename: 'report.pdf', file_data: 'data:application/pdf;base64,cGRm' } },
  ] });
});

it('передаёт три SSE-фрагмента, usage и ровно одно завершение', async () => {
  const events: ChatEvent[] = [];
  const chunks = ['Первый', ' второй', ' третий'].map((content, index) => ({
    choices: [{ index: 0, delta: { content }, finish_reason: index === 2 ? 'stop' : null }],
  }));
  const data = [...chunks, { choices: [], usage: { prompt_tokens: 4, completion_tokens: 3 } }]
    .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('');
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(new Response(`${data}data: [DONE]\n\n`, {
    headers: { 'content-type': 'text/event-stream' },
  }));
  const runner = new ChatRunner((event) => events.push(event),
    (key, input, signal, _, url) => streamOpenAIChat(key, input, signal, fetchRequest, url));
  const input = request();
  runner.start(input, fixtureConnection);
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  expect(events.map((event) => event.type)).toEqual(['activity', 'activity', 'text', 'text', 'text', 'activity', 'usage', 'done']);
  expect(events.filter((event) => event.type === 'activity').map((event) => event.activity.text)).toEqual([
    'Запрос отправляется модели', 'Получаем ответ', 'Токены: вход 4, выход 3',
  ]);
  expect(events.filter((event) => event.type === 'text').map((event) => event.text).join('')).toBe('Первый второй третий');
  for (const event of events) expect(event).toMatchObject({ sessionId: input.sessionId, runId: input.runId });
  expect(fetchRequest).toHaveBeenCalledOnce();
  const [url, options] = fetchRequest.mock.calls[0];
  expect(String(url)).toBe('https://plusvibeapi.ru/v1/chat/completions');
  expect(JSON.parse(String(options?.body))).toEqual({ model: input.modelId, messages: input.messages, stream: true, stream_options: { include_usage: true } });
});

it('отменяет только совпадающий запуск и отбрасывает поздний фрагмент', async () => {
  const events: ChatEvent[] = [];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let closed = false;
  let activeSignal: AbortSignal | undefined;
  const runner = new ChatRunner((event) => events.push(event), async function* (_, input, signal) {
    activeSignal = signal;
    const ids = { sessionId: input.sessionId, runId: input.runId };
    try {
      yield { ...ids, type: 'text', text: 'Получено' };
      await pending;
      yield { ...ids, type: 'text', text: 'Опоздало' };
    } finally {
      closed = true;
    }
  });
  const input = request();
  runner.start(input, fixtureConnection);
  expect(() => runner.start(request(), fixtureConnection)).toThrow('Другой ответ');
  await vi.waitFor(() => expect(events.some((event) => event.type === 'text')).toBe(true));
  runner.stop(request());
  expect(activeSignal?.aborted).toBe(false);
  runner.stop(input);
  runner.stop(input);
  expect(activeSignal?.aborted).toBe(true);
  release();
  await vi.waitFor(() => expect(closed).toBe(true));
  expect(events.filter((event) => event.type !== 'activity')).toEqual([
    { sessionId: input.sessionId, runId: input.runId, type: 'text', text: 'Получено' },
    { sessionId: input.sessionId, runId: input.runId, type: 'cancelled' },
  ]);
});

it('не повторяет платный запрос после ошибки сервера', async () => {
  const events: ChatEvent[] = [];
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: { message: 'fixture' } }, { status: 500 }));
  const runner = new ChatRunner((event) => events.push(event),
    (key, input, signal, _, url) => streamOpenAIChat(key, input, signal, fetchRequest, url));
  runner.start(request(), fixtureConnection);
  await vi.waitFor(() => expect(events.filter((event) => event.type !== 'activity')).toEqual([expect.objectContaining({ type: 'error', reason: 'unavailable' })]));
  expect(fetchRequest).toHaveBeenCalledOnce();
});

it('проверяет каждый вызов по режиму активного запуска и отклоняет поддельную запись в плане', () => {
  const runner = new ChatRunner(() => {}, async function* () {});
  const invoke = vi.fn();
  const plan = request();
  runner.start(plan, fixtureConnection, 'plan');
  for (const name of ['propose_edit', 'write_file', 'apply_edit', 'constructor']) {
    expect(() => runner.invokeTool(plan, name, invoke)).toThrow('Инструмент недоступен');
  }
  expect(() => runner.invokeTool(request(), 'read_file', invoke)).toThrow('Запуск больше не активен');
  expect(invoke).not.toHaveBeenCalled();
  for (const name of ['list_files', 'search_text', 'read_file']) runner.invokeTool(plan, name, invoke);
  expect(invoke).toHaveBeenCalledTimes(3);
  runner.stop(plan);
  expect(() => runner.invokeTool(plan, 'read_file', invoke)).toThrow('Запуск больше не активен');
  const agent = request();
  runner.start(agent, fixtureConnection, 'agent');
  runner.invokeTool(agent, 'propose_edit', invoke);
  expect(() => runner.invokeTool(agent, 'write_file', invoke)).toThrow('Инструмент недоступен');
  runner.stop(agent);
  const chat = request();
  runner.start(chat, fixtureConnection);
  expect(() => runner.invokeTool(chat, 'read_file', invoke)).toThrow('Инструмент недоступен');
  runner.dispose();
});

const fixtureConnection = { baseURL: fixtureProfile.baseURL, generation: plusVibeGeneration, key: 'fixture-key' };

it('не запускает генерацию без ключа выбранного подключения', () => {
  const stream = vi.fn();
  const emit = vi.fn();
  const runner = new ChatRunner(emit, stream);
  runner.start(request(), { baseURL: 'https://example.invalid/v1', key: undefined });
  expect(stream).not.toHaveBeenCalled();
  expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', reason: 'no-key' }));
});

it('reports a truncated stream once without repeating the paid request', async () => {
  const events: ChatEvent[] = [];
  const chunk = { choices: [{ index: 0, delta: { content: 'partial' }, finish_reason: null }] };
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(new Response('data: ' + JSON.stringify(chunk) + '\n\n', {
    headers: { 'content-type': 'text/event-stream' },
  }));
  const runner = new ChatRunner(event => events.push(event),
    (key, input, signal, _, url) => streamOpenAIChat(key, input, signal, fetchRequest, url));
  runner.start(request(), fixtureConnection);
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', reason: 'incomplete-stream' }));
  expect(events.filter(e => e.type !== 'activity').map(e => e.type)).toEqual(['text', 'error']);
  expect(fetchRequest).toHaveBeenCalledOnce();
});
