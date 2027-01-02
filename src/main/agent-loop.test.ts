import { plusVibeGeneration } from './providers/generation';
import { PLUSVIBE_PROFILE as fixtureProfile } from '../shared/plusvibe';
import { polzaSearch } from './providers/polza-search';
import { randomUUID } from 'node:crypto';
import { mkdir, stat, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { ChatEvent, ChatRequest } from '../shared/chat';
import { ChatRunner } from './chat-runner';
import { streamOpenAIChat } from './openai-chat';
import { ProjectTools } from './project-tools';
import { webFetch } from './web-fetch';
import { plusVibeSearch, requestPlusVibeSearch as webSearch } from './providers/plusvibe-search';
import { runProjectCommand, runSystemCommand } from './system-command';

function fixture(fetchRequest: typeof fetch, fetchPage?: typeof webFetch) {
  const input: ChatRequest = { sessionId: randomUUID(), runId: randomUUID(), modelId: 'fixture/model', messages: [{ role: 'user', content: 'Read the project file' }] };
  const events: ChatEvent[] = [];
  const runner = new ChatRunner((event) => events.push(event),
    (key, request, signal, _, baseURL, round) => streamOpenAIChat(key, request, signal, fetchRequest, baseURL, round), fetchPage);
  return { input, events, runner };
}

it('отправляет один полный результат трёх чтений, сохраняя все id инструментов', async () => {
  const read = (id: string) => stream({ delta: { tool_calls: [
    { index: 0, id, type: 'function', function: { name: 'read_file', arguments: '{"path":"x.ts"}' } },
  ] }, finish_reason: 'tool_calls' });
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(read('a')).mockResolvedValueOnce(read('b'))
    .mockResolvedValueOnce(read('c')).mockResolvedValueOnce(stream({ delta: { content: 'OK' }, finish_reason: 'stop' }));
  const { input, events, runner } = fixture(http);
  const tools = new ProjectTools('fixture');
  const text = '1234567890'.repeat(1800);
  const execute = vi.spyOn(tools, 'execute').mockResolvedValue({ path: 'x.ts', text, truncated: false });
  const options = { temperature: 0, reasoning_effort: 'high' } as const;
  runner.start({ ...input, options }, fixtureConnection, 'agent', tools);
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  expect(execute).toHaveBeenCalledTimes(3);
  for (const [, init] of http.mock.calls) expect(JSON.parse(String(init?.body))).toMatchObject(options);
  const body = String(http.mock.calls[3][1]?.body);
  const results = JSON.parse(body).messages.filter((m: { role: string }) => m.role === 'tool');
  expect(results.map((m: { tool_call_id: string }) => m.tool_call_id)).toEqual(['a', 'b', 'c']);
  expect(body.split(text)).toHaveLength(2);
  expect(JSON.parse(results[2].content).text).toBe(text);
});

function stream(...chunks: { delta: object; finish_reason?: string }[]) {
  const data = chunks.map((chunk) => `data: ${JSON.stringify({ choices: [{ index: 0, ...chunk }] })}\n\n`).join('');
  return new Response(`${data}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
}

it('разделяет журнал после уведомлений, а не после каждого фрагмента текста', async () => {
  const notice = (id: string) => stream(
    { delta: { content: 'Проверяю ' } },
    { delta: { content: id } },
    { finish_reason: 'tool_calls', delta: { tool_calls: [
      { index: 0, id, type: 'function', function: { name: 'run_command', arguments: '{}' } },
    ] } },
  );
  const { runner, input, events } = fixture(vi.fn<typeof fetch>()
    .mockResolvedValueOnce(notice('a'))
    .mockResolvedValueOnce(notice('b'))
    .mockResolvedValueOnce(stream({ delta: { content: 'Готово' }, finish_reason: 'stop' })));
  runner.start(input, fixtureConnection, 'commands');
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  const answer = events.flatMap(e => e.type === 'text' ? [e.text] : []).join('');
  const offsets = [...new Set(events.flatMap(e => e.type === 'activity' ? [e.activity.offset ?? 0] : []))];
  expect(offsets.map((start, i) => answer.slice(start, offsets[i + 1])))
    .toEqual(['Проверяю a', 'Проверяю b', 'Готово']);
});

function calls(ids: string[]) {
  return stream({ finish_reason: 'tool_calls', delta: { tool_calls: ids.map((id, index) => ({
    index, id, type: 'function', function: { name: 'list_files', arguments: '{}' },
  })) } });
}

it.each([true, false])('winver запускается только после подтверждения: %s', async (approved) => {
  const fetchRequest = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: [
      { index: 0, type: 'function', id: 'invalid', function: { name: 'run_command', arguments: '{"command":"winver","args":["/x"]}' } },
      { index: 1, type: 'function', id: 'valid', function: { name: 'run_command', arguments: '{"command":"winver"}' } },
    ] } }))
    .mockResolvedValueOnce(stream({ delta: { content: 'Готово.' }, finish_reason: 'stop' }));
  const input: ChatRequest = { sessionId: randomUUID(), runId: randomUUID(), modelId: 'fixture/model', messages: [{ role: 'user', content: 'Запусти winver' }] };
  const events: ChatEvent[] = [];
  let confirm!: (approved: boolean) => void;
  const confirmCommand = vi.fn(() => new Promise<boolean>((resolve) => { confirm = resolve; }));
  const result = { command: 'winver', exitCode: 0, stdout: '', stderr: '' } as const;
  const execute = vi.fn<typeof runSystemCommand>().mockResolvedValue(result);
  const runner = new ChatRunner((event) => events.push(event),
    (key, request, signal, _, baseURL, round) => streamOpenAIChat(key, request, signal, fetchRequest, baseURL, round),
    undefined, confirmCommand, execute);
  runner.start(input, fixtureConnection, 'commands');
  await vi.waitFor(() => expect(confirmCommand).toHaveBeenCalledExactlyOnceWith('winver', expect.any(AbortSignal)));
  expect(execute).not.toHaveBeenCalled();
  confirm(approved);
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  const payload = JSON.parse(String(fetchRequest.mock.calls[1][1]?.body));
  expect(payload.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(['run_command']);
  expect(JSON.parse(payload.messages.at(-2).content)).toHaveProperty('error');
  if (approved) {
    expect(execute).toHaveBeenCalledExactlyOnceWith('winver', expect.any(AbortSignal));
    expect(JSON.parse(payload.messages.at(-1).content)).toEqual(result);
  } else {
    expect(execute).not.toHaveBeenCalled();
    expect(JSON.parse(payload.messages.at(-1).content)).toHaveProperty('status', 'rejected');
  }
});

it.skipIf(!['win32', 'darwin', 'linux'].includes(process.platform)).each(['approved', 'rejected', 'cancelled', 'plan', 'edits', 'commands', 'all'] as const)(
  'терминал агента: %s', async (decision) => {
    const command = process.platform !== 'win32' ? 'pwd' : 'Get-Location';
    const cwd = await realpath(tmpdir());
    const fetchRequest = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: [{
        index: 0, type: 'function', id: 'terminal', function: { name: 'run_terminal', arguments: JSON.stringify({ command }) },
      }] } }))
      .mockResolvedValueOnce(stream({ delta: { content: 'Готово.' }, finish_reason: 'stop' }));
    const { input, events } = fixture(fetchRequest);
    let confirm!: (approved: boolean) => void;
    const confirmCommand = vi.fn(() => new Promise<boolean>((resolve) => { confirm = resolve; }));
    const result = { exitCode: 0, stdout: cwd, stderr: '' };
    const execute = vi.fn<typeof runProjectCommand>().mockResolvedValue(result);
    const runner = new ChatRunner((event) => events.push(event),
      (key, request, signal, _, baseURL, round) => streamOpenAIChat(key, request, signal, fetchRequest, baseURL, round),
      undefined, confirmCommand, undefined, execute);
    const autoApproval = decision === 'edits' || decision === 'commands' || decision === 'all' ? decision : 'ask';
    runner.start(input, fixtureConnection, decision === 'plan' ? 'plan' : 'agent', new ProjectTools(cwd), false, decision === 'plan' ? 'all' : autoApproval);
    await vi.waitFor(() => expect(fetchRequest).toHaveBeenCalled());
    const autoApproved = autoApproval === 'commands' || autoApproval === 'all';
    if (decision !== 'plan' && !autoApproved) {
      await vi.waitFor(() => expect(confirmCommand).toHaveBeenCalledExactlyOnceWith(command, expect.any(AbortSignal), cwd));
      expect(execute).not.toHaveBeenCalled();
      if (decision === 'cancelled') runner.stop(input);
      confirm(decision !== 'rejected');
    }
    expect(JSON.parse(String(fetchRequest.mock.calls[0][1]?.body)).tools.some(
      (tool: { function: { name: string } }) => tool.function.name === 'run_terminal',
    )).toBe(decision !== 'plan');
    if (decision === 'cancelled') {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(events.at(-1)?.type).toBe('cancelled');
      expect(execute).not.toHaveBeenCalled();
      expect(fetchRequest).toHaveBeenCalledOnce();
      return;
    }
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
    const payload = JSON.parse(String(fetchRequest.mock.calls[1][1]?.body));
    const content = JSON.parse(payload.messages.at(-1).content);
    if (decision === 'approved' || decision === 'edits' || autoApproved) {
      expect(execute).toHaveBeenCalledExactlyOnceWith(command, cwd, expect.any(AbortSignal));
      expect(content).toEqual(result);
      if (autoApproved) expect(confirmCommand).not.toHaveBeenCalled();
    } else {
      expect(execute).not.toHaveBeenCalled();
      expect(content).toHaveProperty('error');
      if (decision === 'plan') expect(confirmCommand).not.toHaveBeenCalled();
      else expect(content).toHaveProperty('status', 'rejected');
    }
  },
);

it('чат объединяет ссылки и команды без доступа к проекту и платного поиска', async () => {
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValueOnce(stream({ delta: { content: 'OK' }, finish_reason: 'stop' }));
  const { runner, input, events } = fixture(fetchRequest);
  runner.start(input, fixtureConnection, 'chat');
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  const { tools } = JSON.parse(String(fetchRequest.mock.calls[0][1]?.body));
  expect(tools.map((tool: { function: { name: string } }) => tool.function.name))
    .toEqual(process.platform === 'win32' ? ['web_fetch', 'run_command'] : ['web_fetch']);
});

it('в режиме «Веб» вызывает web_fetch без проекта и возвращает результат модели', async () => {
  const url = 'https://example.com/';
  const page = { url, text: 'Example Domain', truncated: false };
  const fetchPage = vi.fn<typeof webFetch>().mockResolvedValue(page);
  const fetchRequest = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: [
      { index: 0, type: 'function', id: 'web', function: { name: 'web_fetch', arguments: JSON.stringify({ url }) } },
      { index: 1, type: 'function', id: 'project', function: { name: 'list_files', arguments: '{}' } },
    ] } }))
    .mockResolvedValueOnce(stream({ delta: { content: 'Example Domain' }, finish_reason: 'stop' }));
  const { runner, input, events } = fixture(fetchRequest, fetchPage);
  runner.start(input, fixtureConnection, 'web');
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  expect(fetchPage).toHaveBeenCalledExactlyOnceWith(url, expect.any(AbortSignal));
  const first = JSON.parse(String(fetchRequest.mock.calls[0][1]?.body));
  expect(first.tools).toEqual([expect.objectContaining({ function: expect.objectContaining({ name: 'web_fetch' }) })]);
  expect(first.tool_choice).toBe('auto');
  expect(events).toContainEqual(expect.objectContaining({ type: 'activity', activity: expect.objectContaining({ text: 'Инструменты в запросе к модели: web_fetch' }) }));
  const next = JSON.parse(String(fetchRequest.mock.calls[1][1]?.body)).messages;
  expect(next.at(-2)).toMatchObject({ role: 'tool', tool_call_id: 'web', content: JSON.stringify(page) });
  expect(JSON.parse(next.at(-1).content)).toHaveProperty('error');
});

it('отклоняет локальные адреса и DNS-ответы до HTTP-запроса', async () => {
  const signal = new AbortController().signal;
  const resolve = vi.fn(async () => ['93.184.216.34', '192.168.1.1']);
  await expect(webFetch('http://127.0.0.1/', signal, resolve)).rejects.toThrow('непубличный IP');
  await expect(webFetch('http://[::1]/', signal, resolve)).rejects.toThrow('публичные HTTP(S)');
  expect(resolve).not.toHaveBeenCalled();
  await expect(webFetch('https://example.com/', signal, resolve)).rejects.toThrow('непубличный IP');
  expect(resolve).toHaveBeenCalledExactlyOnceWith('example.com');
});

it.each(['polza', 'plusvibe'] as const)('поиск в чате: изоляция ключей и один поиск — %s', async search => {
  const polza = search === 'polza';
  const searchWeb = vi.fn<typeof webSearch>().mockResolvedValue({ query: 'test', results: [] });
  const fetchRequest = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: [{
      id: 'one', index: 0, type: 'function', function: { name: 'search_public_web', arguments: '{"query":"test"}' },
    }] } }))
    .mockResolvedValueOnce(stream({ delta: { content: 'OK' }, finish_reason: 'stop' }));
  const { runner, input, events } = fixture(fetchRequest);
  runner.start(input, { baseURL: polza ? 'https://polza.ai/api/v1' : 'http://localhost:1234/v1', key: polza ? 'polza-key' : null }, 'chat', undefined,
    polza ? polzaSearch : plusVibeSearch(async () => 'fixture-key', searchWeb));
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  const [first, second] = fetchRequest.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
  if (polza) {
    expect(first.tools).toContainEqual({ type: 'polza:web_search', parameters: { max_results: 5, max_uses: 1 } });
    expect(first.max_tool_calls).toBe(1);
    expect(first.stream_options.include_server_tool_events).toBe(true);
    expect(searchWeb).not.toHaveBeenCalled();
  } else {
    expect(searchWeb).toHaveBeenCalledExactlyOnceWith('test', 'fixture-key', expect.any(AbortSignal), undefined, 5);
    expect(JSON.stringify(first)).not.toContain('fixture-key');
  }
  expect(JSON.stringify(second.tools)).not.toMatch(/polza:web_search|search_public_web/);
});

it.each([true, false])('поиск учитывает бюджет в пакете и останавливается при ошибке: %s', async failed => {
  const execute = vi.fn(async (query: string, _signal: AbortSignal, limit?: number) =>
    failed ? { error: 'HTTP 403' } : { query, results: [] });
  const fetchRequest = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: ['a', 'b', 'c'].map((id, index) => ({
      id, index, type: 'function', function: { name: 'search_public_web', arguments: JSON.stringify({ query: id }) },
    })) } }))
    .mockResolvedValueOnce(stream({ delta: { content: 'Готово.' }, finish_reason: 'stop' }));
  const { runner, input, events } = fixture(fetchRequest);
  runner.start(input, { ...fixtureConnection, searchLimits: { queries: 2, results: 7 } }, 'chat', undefined,
    { kind: 'external', name: 'fixture', execute });
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  expect(execute).toHaveBeenCalledTimes(failed ? 1 : 2);
  expect(execute).toHaveBeenCalledWith('a', expect.any(AbortSignal), 7);
  const next = JSON.parse(String(fetchRequest.mock.calls[1][1]?.body));
  expect(JSON.stringify(next.tools)).not.toContain('search_public_web');
  expect(JSON.parse(next.messages.at(-1).content)).toHaveProperty('error');
});

it.each([true, false])('агент сохраняет инструменты проекта и учитывает разрешение Amadeus Search: %s', async enabled => {
  const execute = vi.fn(async (query: string) => ({ query, results: [] }));
  const fetchRequest = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: [
      { index: 0, type: 'function', id: 'search', function: { name: 'search_public_web', arguments: '{"query":"Electron"}' } },
    ] } }))
    .mockResolvedValueOnce(stream({ delta: { content: 'OK' }, finish_reason: 'stop' }));
  const { runner, input, events } = fixture(fetchRequest);
  runner.start(input, fixtureConnection, 'agent', new ProjectTools(process.cwd()),
    enabled && { kind: 'external', name: 'Amadeus Search', maxQueryLength: 512, execute });
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  const [first, next] = fetchRequest.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
  const names = first.tools.map((tool: { function: { name: string } }) => tool.function.name);
  expect(names).toEqual(expect.arrayContaining(['read_file', 'web_fetch']));
  expect(names.includes('search_public_web')).toBe(enabled);
  if (enabled) expect(first.tools[names.indexOf('search_public_web')].function.parameters.properties.query.maxLength).toBe(512);
  expect(execute).toHaveBeenCalledTimes(enabled ? 1 : 0);
  expect(JSON.stringify(next.tools)).not.toContain('search_public_web');
  if (enabled) expect(events).toContainEqual(expect.objectContaining({ type: 'activity',
    activity: expect.objectContaining({ text: 'Amadeus Search · результатов: 0' }) }));
  else expect(JSON.parse(next.messages.at(-1).content)).toHaveProperty('error');
});

it.each([true, false])('поиск требует согласия и выполняется не более одного раза: %s', async (enabled) => {
  const result = { query: 'Electron', results: [{ title: 'Docs', url: 'https://www.electronjs.org/docs/', snippet: 'Documentation' }] };
  const searchWeb = vi.fn<typeof webSearch>().mockResolvedValue(result);
  const fetchRequest = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: ['first', 'second'].map((id, index) => ({
      id, index, type: 'function', function: { name: 'search_public_web', arguments: '{"query":" Electron "}' },
    })) } }))
    .mockResolvedValueOnce(stream({ delta: { content: 'Готово.' }, finish_reason: 'stop' }));
  const { runner, input, events } = fixture(fetchRequest);
  runner.start(input, fixtureConnection, 'web', undefined, enabled && plusVibeSearch(async () => 'fixture-key', searchWeb));
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  const first = JSON.parse(String(fetchRequest.mock.calls[0][1]?.body));
  expect(first.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(enabled ? ['web_fetch', 'search_public_web'] : ['web_fetch']);
  const next = JSON.parse(String(fetchRequest.mock.calls[1][1]?.body)).messages;
  expect(JSON.parse(next.at(-1).content)).toHaveProperty('error');
  if (enabled) {
    expect(searchWeb).toHaveBeenCalledExactlyOnceWith('Electron', 'fixture-key', expect.any(AbortSignal), undefined, 5);
    expect(JSON.parse(next.at(-2).content)).toEqual(result);
  } else {
    expect(searchWeb).not.toHaveBeenCalled();
    expect(JSON.parse(next.at(-2).content)).toHaveProperty('error');
  }
});

it.each([false, true])('параметры обычного чата без инструментов, настроены: %s', async custom => {
  const response = stream({ delta: { content: 'OK' }, finish_reason: 'stop' });
  if (custom) response.headers.set('x-plusvibe-warnings', 'param_dropped:temperature, param_dropped:reasoning_effort');
  const http = vi.fn<typeof fetch>().mockResolvedValue(response);
  const { runner, input, events } = fixture(http);
  const options = custom ? { temperature: 0.45, reasoning_effort: 'medium' } as const : undefined;
  runner.start({ ...input, options }, fixtureConnection, 'chat', undefined, false, 'ask', undefined, true);
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  expect(http).toHaveBeenCalledOnce();
  const body = JSON.parse(String(http.mock.calls[0][1]?.body));
  expect(body).not.toHaveProperty('tools');
  if (options) {
    expect(body).toMatchObject(options);
    expect(JSON.stringify(events)).toContain('убрал температуру, уровень рассуждения');
  } else {
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('reasoning_effort');
  }
});

it('показывает предупреждение провайдера, если веб-инструменты были сняты', async () => {
  const response = stream({ delta: { content: 'Не могу открыть страницу.' }, finish_reason: 'stop' });
  response.headers.set('x-plusvibe-warnings', 'param_dropped:tools.web_search');
  const { runner, input, events } = fixture(vi.fn<typeof fetch>().mockResolvedValue(response));
  runner.start(input, fixtureConnection, 'web');
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  expect(events.flatMap((event) => event.type === 'activity' ? [event.activity.text] : [])).toEqual(expect.arrayContaining([
    'PlusVibeAPI сообщил, что убрал инструменты из запроса к модели',
    'Модель ответила без вызова веб-инструментов',
  ]));
});

it('веб-поиск использует фиксированный адрес PlusVibeAPI и возвращает только корректные ссылки', async () => {
  const link = { title: 'Docs', url: 'https://www.electronjs.org/docs/', snippet: 'Documentation' };
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ results: [link, link, { ...link, url: 'file:///secret' }] }));
  const signal = new AbortController().signal;
  await expect(webSearch('Electron', 'fixture-key', signal, fetchRequest)).resolves.toEqual({ query: 'Electron', results: [link] });
  const [url, options] = fetchRequest.mock.calls[0];
  expect(String(url)).toBe('https://plusvibeapi.ru/v1/search');
  expect(options).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer fixture-key' } });
  expect(JSON.parse(String(options?.body))).toEqual({ query: 'Electron', max_results: 5, mode: 'turbo' });
});

it.each(['approve', 'reject', 'conflict', 'edits', 'exists', 'outside'] as const)('create_file: %s', async (scenario) => {
  const root = await mkdtemp(join(tmpdir(), 'amadeus-create-'));
  try {
    const file = join(root, 'note.md');
    const path = scenario === 'outside' ? `../${randomUUID()}.md` : 'note.md';
    const content = '# План\nПривет!';
    if (scenario === 'exists') await writeFile(file, 'original');
    const fetchRequest = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: [{
        index: 0, type: 'function', id: 'create', function: { name: 'create_file', arguments: JSON.stringify({ path, content }) },
      }] } }))
      .mockResolvedValueOnce(stream({ delta: { content: 'Result.' }, finish_reason: 'stop' }));
    const { input, events, runner } = fixture(fetchRequest);
    runner.start(input, fixtureConnection, 'agent', new ProjectTools(await realpath(root)), false, scenario === 'edits' ? 'edits' : 'commands');
    if (scenario === 'approve' || scenario === 'reject' || scenario === 'conflict') {
      await vi.waitFor(() => expect(events.at(-1)?.type).toBe('editPreview'));
      const event = events.at(-1);
      if (event?.type !== 'editPreview') throw new Error('Missing preview');
      expect(event.preview).toMatchObject({ create: true, path, newText: content });
      await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
      if (scenario === 'conflict') await writeFile(file, 'original');
      runner.decideEdit({ sessionId: input.sessionId, runId: input.runId, proposalId: event.preview.proposalId, decision: scenario === 'reject' ? 'reject' : 'approve' });
    }
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
    const created = scenario === 'approve' || scenario === 'edits';
    const tool = JSON.parse(String(fetchRequest.mock.calls[1][1]?.body)).messages.at(-1);
    expect(JSON.parse(tool.content).created).toBe(created);
    if (scenario === 'reject' || scenario === 'outside') await expect(readFile(join(root, path))).rejects.toMatchObject({ code: 'ENOENT' });
    else expect(await readFile(file, 'utf8')).toBe(created ? content : 'original');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each(['applied', 'conflict', 'cancelled', 'edits', 'commands', 'deletions', 'all'] as const)('применение правки: %s', async (outcome) => {
  const root = await mkdtemp(join(tmpdir(), 'amadeus-apply-'));
  try {
    const path = join(root, 'note.txt');
    const original = '\ufefffirst\r\nold\r\nend\r\n';
    await writeFile(path, original);
    const fetchRequest = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: [{
        index: 0, type: 'function', id: 'edit', function: {
          name: 'propose_edit', arguments: JSON.stringify({ path: 'note.txt', old_text: 'old\nend', new_text: 'new\nend' }),
        },
      }] } }))
      .mockResolvedValueOnce(stream({ delta: { content: 'Result.' }, finish_reason: 'stop' }));
    const { input, events, runner } = fixture(fetchRequest);
    const autoApproval = outcome === 'edits' || outcome === 'commands' || outcome === 'deletions' || outcome === 'all' ? outcome : 'ask';
    runner.start(input, fixtureConnection, 'agent', new ProjectTools(await realpath(root)), false, autoApproval);
    if (autoApproval === 'edits' || autoApproval === 'all') {
      await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
      expect(events.some((event) => event.type === 'editPreview')).toBe(false);
      expect(events).toContainEqual(expect.objectContaining({ type: 'editOutcome', outcome: 'applied' }));
      expect(await readFile(path, 'utf8')).toBe(original.replace('old', 'new'));
      return;
    }
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('editPreview'));
    const event = events.at(-1);
    if (event?.type !== 'editPreview') throw new Error('Missing preview');
    const decision = { sessionId: input.sessionId, runId: input.runId, proposalId: event.preview.proposalId, decision: 'approve' as const };
    expect(await readFile(path, 'utf8')).toBe(original);
    if (outcome === 'cancelled') {
      runner.stop(input);
      expect(() => runner.decideEdit(decision)).toThrow();
      expect(await readFile(path, 'utf8')).toBe(original);
      expect(fetchRequest).toHaveBeenCalledOnce();
      return;
    }
    const external = original.replace('first', 'other');
    if (outcome === 'conflict') await writeFile(path, external);
    runner.decideEdit(decision);
    expect(() => runner.decideEdit(decision)).toThrow('не активно');
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
    expect(events).toContainEqual(expect.objectContaining({ type: 'editOutcome', outcome: outcome === 'conflict' ? 'conflict' : 'applied' }));
    const tool = JSON.parse(String(fetchRequest.mock.calls[1][1]?.body)).messages.at(-1);
    expect(JSON.parse(tool.content)).toMatchObject({ status: outcome === 'conflict' ? 'conflict' : 'applied', applied: outcome !== 'conflict' });
    if (outcome === 'conflict') expect(JSON.parse(tool.content).message).toContain('new diff');
    expect(await readFile(path, 'utf8')).toBe(outcome === 'conflict' ? external : original.replace('old', 'new'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('отклоняет неоднозначную замену, ждёт решения по точной замене и возвращает отказ без записи', async () => {
  const root = await mkdtemp(join(tmpdir(), 'amadeus-edit-'));
  try {
    const path = join(root, 'note.txt');
    const original = 'first\r\nrepeat repeat\r\nlast';
    await writeFile(path, original);
    const proposal = (id: string, oldText: string) => stream({ finish_reason: 'tool_calls', delta: { tool_calls: [{
      index: 0, id, type: 'function', function: { name: 'propose_edit', arguments: JSON.stringify({ path: 'note.txt', old_text: oldText, new_text: 'updated' }) },
    }] } });
    const fetchRequest = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(proposal('ambiguous', 'repeat'))
      .mockResolvedValueOnce(proposal('exact', 'last'))
      .mockResolvedValueOnce(stream({ delta: { content: 'Отказ принят.' }, finish_reason: 'stop' }));
    const { input, events, runner } = fixture(fetchRequest);
    runner.start(input, fixtureConnection, 'agent', new ProjectTools(await realpath(root)));
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('editPreview'));
    const event = events.at(-1);
    if (event?.type !== 'editPreview') throw new Error('Missing preview');
    expect(event.preview).toMatchObject({ path: 'note.txt', line: 3, oldText: 'last', newText: 'updated' });
    expect(await readFile(path, 'utf8')).toBe(original);
    expect(fetchRequest).toHaveBeenCalledTimes(2);
    const decision = { sessionId: input.sessionId, runId: input.runId, proposalId: event.preview.proposalId, decision: 'reject' as const };
    expect(() => runner.decideEdit({ ...decision, proposalId: randomUUID() })).toThrow('не активно');
    runner.decideEdit(decision);
    expect(() => runner.decideEdit(decision)).toThrow('не активно');
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
    const result = (request: number) => JSON.parse(String(fetchRequest.mock.calls[request][1]?.body)).messages.at(-1);
    expect(JSON.parse(result(1).content)).toEqual({ error: 'Исходный фрагмент встречается несколько раз' });
    expect(result(2).tool_call_id).toBe('exact');
    expect(JSON.parse(result(2).content)).toEqual({ status: 'rejected', applied: false });
    expect(await readFile(path, 'utf8')).toBe(original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('собирает перемежающиеся фрагменты, проверяет аргументы и возвращает результаты в порядке вызовов', async () => {
  const root = await mkdtemp(join(tmpdir(), 'amadeus-agent-'));
  try {
    await writeFile(join(root, 'note.txt'), 'fixture file contents');
    const fetchRequest = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(stream({ delta: { content: 'Читаю. ', tool_calls: [
        { index: 1, id: 'bad', type: 'function', function: { name: 'read_file', arguments: '{"path":5}' } },
        { index: 0, id: 'ca', type: 'function', function: { name: 'read_', arguments: '{"path":"note' } },
      ] } }, { delta: { tool_calls: [
        { index: 0, id: 'll', function: { name: 'file', arguments: '.txt"}' } },
        { index: 2, id: 'invalid', type: 'function', function: { name: 'list_files', arguments: '{' } },
        { index: 3, id: 'denied', type: 'function', function: { name: 'write_file', arguments: '{}' } },
      ] }, finish_reason: 'tool_calls' }))
      .mockResolvedValueOnce(stream({ delta: { content: 'Файл прочитан.' }, finish_reason: 'stop' }));
    const { input, events, runner } = fixture(fetchRequest);
    const tools = new ProjectTools(await realpath(root));
    const execute = vi.spyOn(tools, 'execute');
    runner.start(input, fixtureConnection, 'plan', tools);
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
    expect(execute).toHaveBeenCalledExactlyOnceWith('read_file', { path: 'note.txt' }, expect.any(AbortSignal));
    const first = JSON.parse(String(fetchRequest.mock.calls[0][1]?.body));
    expect(first.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(['list_files', 'search_text', 'read_file']);
    const next = JSON.parse(String(fetchRequest.mock.calls[1][1]?.body)).messages;
    expect(next[1]).toMatchObject({ role: 'assistant', content: 'Читаю. ', tool_calls: [{ id: 'call' }, { id: 'bad' }, { id: 'invalid' }, { id: 'denied' }] });
    expect(next.slice(2).map((item: { tool_call_id: string }) => item.tool_call_id)).toEqual(['call', 'bad', 'invalid', 'denied']);
    expect(JSON.parse(next[2].content)).toMatchObject({ text: 'fixture file contents' });
    for (const item of next.slice(3)) expect(JSON.parse(item.content)).toHaveProperty('error');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each([
  { modelRequests: 2, toolCalls: 10, executed: 2 },
  { modelRequests: 10, toolCalls: 3, executed: 2 },
  { modelRequests: 1, toolCalls: 10, executed: 0 },
])('соблюдает лимиты $modelRequests/$toolCalls без частичного запуска пакета', async ({ modelRequests, toolCalls, executed }) => {
  const fetchRequest = vi.fn<typeof fetch>().mockImplementation(async () => calls(['a', 'b']));
  const { input, events, runner } = fixture(fetchRequest);
  const tools = new ProjectTools('unused');
  const execute = vi.spyOn(tools, 'execute').mockResolvedValue({ files: [] });
  runner.start(input, { key: 'test', baseURL: 'https://example.invalid/v1',
    limits: { modelRequests, toolCalls, responseSeconds: 30, backgroundSeconds: 10 } }, 'agent', tools);
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', reason: 'agent-limit' }));
  expect(fetchRequest).toHaveBeenCalledTimes(executed / 2 + 1);
  expect(execute).toHaveBeenCalledTimes(executed);
});

it.each([{ batch: 10, requests: 101, executed: 1000 }, { batch: 80, requests: 13, executed: 960 }])(
  'останавливает бесконечный сценарий: пакет из $batch вызовов', async ({ batch, requests, executed }) => {
    const fetchRequest = vi.fn<typeof fetch>().mockImplementation(async () => calls(Array.from({ length: batch }, (_, index) => `call-${index}`)));
    const { input, events, runner } = fixture(fetchRequest);
    const tools = new ProjectTools('unused');
    const execute = vi.spyOn(tools, 'execute').mockResolvedValue({ files: [] });
    runner.start(input, fixtureConnection, 'agent', tools);
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', reason: 'agent-limit' }));
    expect(fetchRequest).toHaveBeenCalledTimes(requests);
    expect(execute).toHaveBeenCalledTimes(executed);
  },
);

it('отменяет активный инструмент и не запускает второй вызов или продолжение', async () => {
  const fetchRequest = vi.fn<typeof fetch>().mockResolvedValueOnce(calls(['first', 'second']));
  const { input, events, runner } = fixture(fetchRequest);
  const tools = new ProjectTools('unused');
  let finish!: () => void;
  const execute = vi.spyOn(tools, 'execute').mockImplementation((_, __, signal) => new Promise((resolve) => {
    finish = () => resolve({ files: [] });
    signal.addEventListener('abort', finish, { once: true });
  }));
  runner.start(input, fixtureConnection, 'plan', tools);
  await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
  runner.stop(input);
  expect(execute.mock.calls[0][2].aborted).toBe(true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(execute).toHaveBeenCalledOnce();
  expect(fetchRequest).toHaveBeenCalledOnce();
  expect(events.filter((event) => event.type !== 'activity')).toEqual([{ sessionId: input.sessionId, runId: input.runId, type: 'cancelled' }]);
});

it.each(['rename', 'reject', 'changed', 'occupied', 'edits', 'outside', 'protected', 'missing'] as const)('move_file: %s', async (scenario) => {
  const root = await mkdtemp(join(tmpdir(), 'amadeus-move-'));
  try {
    const path = 'original.txt';
    const destination = scenario === 'outside' ? `../${randomUUID()}.txt` : scenario === 'protected' ? '.env'
      : scenario === 'missing' ? 'missing/file.txt' : scenario === 'rename' ? 'new.txt' : 'docs/new.txt';
    const original = join(root, path);
    const target = join(root, destination);
    const contents = '\ufeffПривет\r\n';
    await mkdir(join(root, 'docs'));
    await writeFile(original, contents);
    const fetchRequest = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: [{
        index: 0, type: 'function', id: 'move', function: { name: 'move_file', arguments: JSON.stringify({ path, destination }) },
      }] } }))
      .mockResolvedValueOnce(stream({ delta: { content: 'Result.' }, finish_reason: 'stop' }));
    const { input, events, runner } = fixture(fetchRequest);
    runner.start(input, fixtureConnection, 'agent', new ProjectTools(await realpath(root)), false, scenario === 'edits' ? 'edits' : 'commands');
    if (['rename', 'reject', 'changed', 'occupied'].includes(scenario)) {
      await vi.waitFor(() => expect(events.at(-1)?.type).toBe('editPreview'));
      const event = events.at(-1);
      if (event?.type !== 'editPreview') throw new Error('Missing preview');
      expect(event.preview).toMatchObject({ path, destination });
      await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' });
      if (scenario === 'changed') await writeFile(original, 'changed');
      if (scenario === 'occupied') await writeFile(target, 'occupied');
      runner.decideEdit({ sessionId: input.sessionId, runId: input.runId, proposalId: event.preview.proposalId, decision: scenario === 'reject' ? 'reject' : 'approve' });
    }
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
    const moved = scenario === 'rename' || scenario === 'edits';
    const tool = JSON.parse(String(fetchRequest.mock.calls[1][1]?.body)).messages.at(-1);
    const result = JSON.parse(tool.content);
    expect(result.moved).toBe(moved);
    if (scenario === 'changed' || scenario === 'occupied') expect(result.status).toBe('conflict');
    if (moved) {
      await expect(stat(original)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await readFile(target, 'utf8')).toBe(contents);
    } else {
      expect(await readFile(original, 'utf8')).toBe(scenario === 'changed' ? 'changed' : contents);
      if (scenario === 'occupied') expect(await readFile(target, 'utf8')).toBe('occupied');
      else await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each(['approve', 'reject', 'conflict', 'edits', 'exists', 'outside'] as const)('create_directory: %s', async (scenario) => {
  const root = await mkdtemp(join(tmpdir(), 'amadeus-create-'));
  try {
    const file = join(root, 'nested/docs');
    const path = scenario === 'outside' ? `../${randomUUID()}.md` : 'nested/docs';
    const parent = join(root, 'nested');
    if (scenario === 'exists') await mkdir(file, { recursive: true });
    const fetchRequest = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: [{
        index: 0, type: 'function', id: 'create', function: { name: 'create_directory', arguments: JSON.stringify({ path }) },
      }] } }))
      .mockResolvedValueOnce(stream({ delta: { content: 'Result.' }, finish_reason: 'stop' }));
    const { input, events, runner } = fixture(fetchRequest);
    runner.start(input, fixtureConnection, 'agent', new ProjectTools(await realpath(root)), false, scenario === 'edits' ? 'edits' : 'commands');
    if (scenario === 'approve' || scenario === 'reject' || scenario === 'conflict') {
      await vi.waitFor(() => expect(events.at(-1)?.type).toBe('editPreview'));
      const event = events.at(-1);
      if (event?.type !== 'editPreview') throw new Error('Missing preview');
      expect(event.preview).toMatchObject({ create: true, path, directories: ['nested', path] });
      await expect(stat(parent)).rejects.toMatchObject({ code: 'ENOENT' });
      if (scenario === 'conflict') await writeFile(parent, 'original');
      runner.decideEdit({ sessionId: input.sessionId, runId: input.runId, proposalId: event.preview.proposalId, decision: scenario === 'reject' ? 'reject' : 'approve' });
    }
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
    const created = scenario === 'approve' || scenario === 'edits';
    const tool = JSON.parse(String(fetchRequest.mock.calls[1][1]?.body)).messages.at(-1);
    expect(JSON.parse(tool.content).created).toBe(created);
    if (scenario === 'exists') expect(JSON.parse(tool.content).alreadyExists).toBe(true);
    if (scenario === 'conflict') expect(await readFile(parent, 'utf8')).toBe('original');
    else if (scenario === 'reject' || scenario === 'outside') await expect(stat(parent)).rejects.toMatchObject({ code: 'ENOENT' });
    else expect((await stat(file)).isDirectory()).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each([
  ['applied', 'ask'], ['rejected', 'edits'], ['conflict', 'commands'],
  ['applied', 'deletions'], ['applied', 'all'], ['failed', 'deletions'],
  ['protected', 'all'], ['folder', 'all'],
] as const)('delete_file: %s (%s)', async (scenario, approval) => {
  const root = await mkdtemp(join(tmpdir(), 'amadeus-trash-'));
  try {
    const path = scenario === 'protected' ? '.env' : 'example.txt';
    const cwd = await realpath(root);
    const file = join(cwd, path);
    if (scenario === 'folder') await mkdir(file);
    else await writeFile(file, 'content');
    const trash = vi.fn(async (target: string) => {
      if (scenario === 'failed') throw new Error('unavailable');
      if (target !== file) throw new Error('Unexpected path');
      await rm(target);
    });
    const fetchRequest = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: [{
        index: 0, type: 'function', id: 'trash', function: { name: 'delete_file', arguments: JSON.stringify({ path }) },
      }] } }))
      .mockResolvedValueOnce(stream({ delta: { content: 'Result.' }, finish_reason: 'stop' }));
    const { input, events, runner } = fixture(fetchRequest);
    runner.start(input, fixtureConnection, 'agent', new ProjectTools(cwd, trash), false, approval);
    const blocked = scenario === 'folder' || scenario === 'protected';
    const automatic = approval === 'all' || approval === 'deletions';
    if (!blocked && !automatic) {
      await vi.waitFor(() => expect(events.at(-1)?.type).toBe('editPreview'));
      const event = events.at(-1);
      if (event?.type !== 'editPreview') throw new Error('Missing preview');
      expect(event.preview).toMatchObject({ trash: true, path, oldText: 'content' });
      expect(trash).not.toHaveBeenCalled();
      if (scenario === 'conflict') await writeFile(file, 'changed');
      runner.decideEdit({ sessionId: input.sessionId, runId: input.runId, proposalId: event.preview.proposalId,
        decision: scenario === 'rejected' ? 'reject' : 'approve' });
    }
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
    const tool = JSON.parse(String(fetchRequest.mock.calls[1][1]?.body)).messages.at(-1);
    const result = JSON.parse(tool.content);
    expect(result.deleted).toBe(scenario === 'applied');
    if (!blocked) expect(result.status).toBe(scenario);
    if (blocked || automatic) expect(events.some(event => event.type === 'editPreview')).toBe(false);
    expect(trash).toHaveBeenCalledTimes(scenario === 'applied' || scenario === 'failed' ? 1 : 0);
    if (scenario === 'applied') await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
    else if (scenario !== 'folder') expect(await readFile(file, 'utf8')).toBe(scenario === 'conflict' ? 'changed' : 'content');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const fixtureConnection = { baseURL: fixtureProfile.baseURL, generation: plusVibeGeneration, key: 'fixture-key' };

it('sends the account prompt first without changing stored messages', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(stream({ delta: { content: 'ok' }, finish_reason: 'stop' }));
  const { runner, input, events } = fixture(send);
  const transient = { ...input, accountPrompt: 'brief' };
  runner.start(transient, fixtureConnection, 'chat');
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  const body = JSON.parse(String(send.mock.calls[0][1]?.body));
  expect(body.messages).toEqual([{ role: 'system', content: 'brief' }, ...input.messages]);
  expect(input.messages).toHaveLength(1);
});

it.each(['contextTokens','taskTokens','budgetRub'] as const)('останавливает агента до запроса при лимите %s', async key => {
  const fetchRequest = vi.fn<typeof fetch>();
  const { input, events, runner } = fixture(fetchRequest);
  runner.start(input, { key: 'test', baseURL: 'https://example.invalid/v1',
    limits: { modelRequests: 10, toolCalls: 10, responseSeconds: 30, backgroundSeconds: 10, rateRub: 100000000, [key]: 1 } }, 'agent', new ProjectTools('unused'));
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', reason: 'agent-limit' }));
  expect(fetchRequest).not.toHaveBeenCalled();
});

it.each([['length', 'output-limit'], ['content_filter', 'content-filter']] as const)(
  'не выполняет инструмент после остановки %s и сохраняет полученный текст', async (finish_reason, reason) => {
    const execute = vi.fn();
    const fetchRequest = vi.fn<typeof fetch>().mockResolvedValueOnce(stream({ finish_reason, delta: {
      content: 'Часть ответа', tool_calls: [{ index: 0, type: 'function', id: 'search',
        function: { name: 'search_public_web', arguments: '{"query":"Electron"}' } }],
    } }));
    const { runner, input, events } = fixture(fetchRequest);
    runner.start(input, fixtureConnection, 'agent', new ProjectTools(process.cwd()), { kind: 'external', name: 'Test', execute });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', reason }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'text', text: 'Часть ответа' }));
    expect(execute).not.toHaveBeenCalled();
    expect(fetchRequest).toHaveBeenCalledOnce();
  });

it('passes only requested local attachment fragments to the next agent round', async () => {
  const http = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(stream({ finish_reason: 'tool_calls', delta: { tool_calls: [
      { index: 0, id: 'read', type: 'function', function: { name: 'read_attachment', arguments: '{}' } },
    ] } }))
    .mockResolvedValueOnce(stream({ delta: { content: 'Готово' }, finish_reason: 'stop' }));
  const { input, events, runner } = fixture(http);
  const readLocal = vi.fn(async () => ({ text: 'selected-fragment', truncated: false }));
  runner.start({ ...input, readLocal }, fixtureConnection, 'agent', new ProjectTools('fixture'));
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  expect(readLocal).toHaveBeenCalledOnce();
  expect(String(http.mock.calls[0][1]?.body)).toContain('read_attachment');
  expect(String(http.mock.calls[1][1]?.body)).toContain('selected-fragment');
  expect(JSON.stringify(events)).not.toContain('selected-fragment');
});

it('передаёт accountPrompt + skillsPrompt, выполняет read_skill и дедуплицирует повторное чтение', async () => {
  const longText = 'S'.repeat(800);
  const callSkill = (id: string) => stream({ finish_reason: 'tool_calls', delta: { tool_calls: [
    { index: 0, id, type: 'function', function: { name: 'read_skill', arguments: '{"skill_id":"deep-research"}' } },
  ] } });
  const http = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(callSkill('s1'))
    .mockResolvedValueOnce(callSkill('s2'))
    .mockResolvedValueOnce(stream({ delta: { content: 'Готово' }, finish_reason: 'stop' }));
  const reader = vi.fn(async (skillId: string) => ({ skill_id: skillId, name: 'Deep Research', text: longText }));
  const { input, events, runner } = fixture(http);
  runner.start(
    { ...input, accountPrompt: 'Account brief', skillsPrompt: '<available_skills>- deep-research</available_skills>' },
    fixtureConnection, 'agent', new ProjectTools('fixture'), false, 'ask', undefined, false, reader,
  );
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'));
  expect(reader).toHaveBeenCalledTimes(2);
  const firstBody = JSON.parse(String(http.mock.calls[0][1]?.body));
  expect(firstBody.messages[0]).toEqual({
    role: 'system',
    content: 'Account brief\n\n<available_skills>- deep-research</available_skills>',
  });
  expect(firstBody.tools.some((t: { function: { name: string } }) => t.function.name === 'read_skill')).toBe(true);
  const thirdBody = String(http.mock.calls[2][1]?.body);
  expect(thirdBody.split(longText)).toHaveLength(2);
  const toolMessages = JSON.parse(thirdBody).messages.filter((m: { role: string }) => m.role === 'tool');
  expect(JSON.parse(toolMessages[0].content)).toMatchObject({ skill_id: 'deep-research', identicalToLaterRead: 's2' });
  expect(events.some((e) => e.type === 'activity' && e.activity.text.includes('read_skill · Скилл загружен'))).toBe(true);
});
