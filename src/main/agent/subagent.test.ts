import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ChatEvent, ChatRequest } from '../../shared/chat';
import { ChatRunner } from '../chat-runner';
import { streamOpenAIChat } from '../openai-chat';
import { ProjectTools } from '../project-tools';
import { MAX_SUBAGENT_SUMMARY_CHARS, executeSubagent } from './subagent';
import { EditReview } from './edit-review';

const fixtureConnection = {
  baseURL: 'https://example.invalid/v1',
  key: 'test-key',
  subagents: { enabled: true, fastModel: 'fast-model' },
};

function sse(...chunks: { delta: object; finish_reason?: string; usage?: { prompt_tokens: number; completion_tokens: number } }[]) {
  const data = chunks.map((chunk) => {
    const { usage, ...choice } = chunk;
    return `data: ${JSON.stringify({ choices: [{ index: 0, ...choice }], ...(usage ? { usage } : {}) })}\n\n`;
  }).join('');
  return new Response(`${data}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
}

function makeRunner(fetchRequest: typeof fetch) {
  const input: ChatRequest = {
    sessionId: randomUUID(),
    runId: randomUUID(),
    modelId: 'main-model',
    messages: [{ role: 'user', content: 'Analyze the repository in parallel' }],
  };
  const events: ChatEvent[] = [];
  const runner = new ChatRunner(
    (event) => events.push(event),
    (key, request, signal, _, baseURL, round) => streamOpenAIChat(key, request, signal, fetchRequest, baseURL, round),
  );
  return { input, events, runner };
}

describe('subagents', () => {
  it('uses backup once and resumes with the same model', async () => {
    const signal = new AbortController().signal;
    const input = { role: 'general', title: 'X', prompt: 'Go' };
    const models: string[] = [];
    const deps: Parameters<typeof executeSubagent>[0] = {
      parentIds: { sessionId: randomUUID(), runId: randomUUID() },
      modelId: 'main', key: 'k', baseURL: fixtureConnection.baseURL,
      searchLimits: { queries: 5, results: 5 }, search: false,
      edits: new EditReview(() => {}, () => {}, (_ids, _n, fn) => fn(signal)),
      team: { assignments: { general: { provider: 'p', model: 'a', fallbackModel: 'b' } }, resolve: async () => fixtureConnection },
      emit: () => {}, activity: () => {},
      wholeResponse: (provider, model) => provider === 'p' && model === 'a',
      stream: (key, req, sig, _, url, round) => {
        expect(req.options?.wholeResponse).toBe(req.modelId === 'a');
        models.push(req.modelId);
        if (req.modelId === 'a') throw new Error('HTTP 503');
        return streamOpenAIChat(key, req, sig, async () => sse({ delta: { content: 'OK' }, finish_reason: 'stop' }), url, round);
      },
    };
    const unknown = await executeSubagent(deps, { ...input, session_id: randomUUID() }, signal);
    expect(unknown.error).toContain('session_id');
    const result = await executeSubagent(deps, { ...input, session_id: '00000000-0000-0000-0000-000000000000' }, signal);
    expect(result.session_id).not.toBe('00000000-0000-0000-0000-000000000000');
    expect(result).toMatchObject({ ok: true, model: 'b', session_id: expect.any(String) });
    const resumed = await executeSubagent(deps, { ...input, session_id: result.session_id }, signal);
    expect(resumed.ok).toBe(true);
    expect(models).toEqual(['a', 'b', 'b']);
    const failed = await executeSubagent({ ...deps, stream: () => { throw new Error(''); } }, input, signal);
    expect(failed.error).toMatch(/\S/);
  });
  it('runs multiple subagents concurrently in one round and preserves tool_call_id order', async () => {
    let activeChildren = 0;
    let maxConcurrent = 0;
    let releaseAll!: () => void;
    let arrived = 0;
    const gate = new Promise<void>((resolve) => { releaseAll = resolve; });

    const fetchRequest = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.messages[0]?.role === 'system' && String(body.messages[0].content).startsWith('Ты ')) {
        // Child subagent request: assert no recursion and no write/terminal tools
        const toolNames = (body.tools ?? []).map((t: { function: { name: string } }) => t.function.name);
        expect(toolNames).not.toContain('run_subagent');
        expect(toolNames).not.toContain('propose_edit');
        expect(toolNames).not.toContain('run_terminal');
        expect(toolNames).not.toContain('create_file');

        activeChildren++;
        maxConcurrent = Math.max(maxConcurrent, activeChildren);
        arrived++;
        if (arrived === 3) releaseAll();
        await gate;
        activeChildren--;

        const prompt = String(body.messages.at(-1)?.content ?? '');
        const tag = prompt.includes('Task A') ? 'A' : prompt.includes('Task B') ? 'B' : 'C';
        return sse(
          { delta: { content: `Result ${tag}` }, finish_reason: 'stop', usage: { prompt_tokens: 100, completion_tokens: 20 } },
        );
      }

      // Parent turn 1: spawn 3 parallel subagents
      if (body.messages.every((m: { role: string }) => m.role !== 'tool')) {
        const parentTools = (body.tools ?? []).map((t: { function: { name: string } }) => t.function.name);
        expect(parentTools).toContain('run_subagent');
        return sse({
          finish_reason: 'tool_calls',
          delta: {
            tool_calls: [
              { index: 0, id: 'sub-1', type: 'function', function: { name: 'run_subagent', arguments: JSON.stringify({ role: 'explorer', title: 'Explore A', prompt: 'Task A', session_id: '00000000-0000-0000-0000-000000000000' }) } },
              { index: 1, id: 'sub-2', type: 'function', function: { name: 'run_subagent', arguments: JSON.stringify({ role: 'research', title: 'Research B', prompt: 'Task B', model: 'fast' }) } },
              { index: 2, id: 'sub-3', type: 'function', function: { name: 'run_subagent', arguments: JSON.stringify({ role: 'reviewer', title: 'Review C', prompt: 'Task C' }) } },
            ],
          },
        });
      }

      // Parent turn 2: verify exact order and contents
      const toolMessages = body.messages.filter((m: { role: string }) => m.role === 'tool');
      expect(toolMessages.map((m: { tool_call_id: string }) => m.tool_call_id)).toEqual(['sub-1', 'sub-2', 'sub-3']);
      expect(JSON.parse(toolMessages[0].content)).toMatchObject({ ok: true, role: 'explorer', model: 'main-model', summary: 'Result A' });
      expect(JSON.parse(toolMessages[1].content)).toMatchObject({ ok: true, role: 'research', model: 'fast-model', summary: 'Result B' });
      expect(JSON.parse(toolMessages[2].content)).toMatchObject({ ok: true, role: 'reviewer', model: 'main-model', summary: 'Result C' });
      return sse({ delta: { content: 'All done' }, finish_reason: 'stop' });
    });

    const { input, events, runner } = makeRunner(fetchRequest);
    runner.start(input, fixtureConnection, 'agent', new ProjectTools(process.cwd()));
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'), { timeout: 5000 });
    expect(maxConcurrent).toBe(3);
    expect(events.some((e) => e.type === 'activity' && e.activity.text.includes('run_subagent · Субагент завершил работу'))).toBe(true);
    const subEvents = events.filter((e): e is Extract<ChatEvent, { type: 'subagent' }> => e.type === 'subagent');
    expect(subEvents.some((e) => e.subagent.status === 'running' && e.subagent.title === 'Explore A')).toBe(true);
    expect(subEvents.filter((e) => e.subagent.status === 'done')).toHaveLength(3);
    expect(subEvents.find((e) => e.subagent.status === 'done' && e.subagent.title === 'Research B')?.subagent).toMatchObject({
      role: 'research',
      model: 'fast-model',
      step: 'Завершено',
      inputTokens: 100,
      outputTokens: 20,
    });
  });

  it('rejects explorer and reviewer roles when no project folder is open', async () => {
    const edits = new EditReview(() => {}, () => {}, (_ids, _n, fn) => fn(new AbortController().signal));
    const deps = {
      parentIds: { sessionId: randomUUID(), runId: randomUUID() },
      modelId: 'main-model',
      key: 'k',
      baseURL: 'https://example.invalid/v1',
      searchLimits: { queries: 5, results: 5 },
      search: false as const,
      edits,
      stream: streamOpenAIChat,
      emit: () => {},
      activity: () => {},
    };
    const r1 = await executeSubagent(deps, { role: 'explorer', title: 'X', prompt: 'Inspect' }, new AbortController().signal);
    const r2 = await executeSubagent(deps, { role: 'reviewer', title: 'Y', prompt: 'Review' }, new AbortController().signal);
    expect(r1).toHaveProperty('error');
    expect(r2).toHaveProperty('error');
  });

  it('preloads skill_id into child system prompt and truncates oversized summary', async () => {
    const huge = 'Z'.repeat(MAX_SUBAGENT_SUMMARY_CHARS + 5000);
    const fetchRequest = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      expect(body.messages[0].content).toContain('<active_skill id="deep-research">');
      expect(body.messages[0].content).toContain('SKILL_BODY_MARKER');
      expect(body.messages[0].content).toContain('PROJECT_RULE_MARKER');
      return sse({ delta: { content: huge }, finish_reason: 'stop', usage: { prompt_tokens: 50, completion_tokens: 100 } });
    });
    const edits = new EditReview(() => {}, () => {}, (_ids, _n, fn) => fn(new AbortController().signal));
    const result = await executeSubagent({
      parentIds: { sessionId: randomUUID(), runId: randomUUID() },
      modelId: 'main-model',
      key: 'k',
      baseURL: 'https://example.invalid/v1',
      searchLimits: { queries: 5, results: 5 },
      search: false,
      rulesSource: { root: 'fixture', prompt: 'PROJECT_RULE_MARKER' },
      skillsReader: async (id) => ({ skill_id: id, text: 'SKILL_BODY_MARKER' }),
      edits,
      stream: (key, req, signal, _, baseURL, round) => streamOpenAIChat(key, req, signal, fetchRequest, baseURL, round),
      emit: () => {},
      activity: () => {},
    }, { role: 'general', title: 'Big', prompt: 'Go', skill_id: 'deep-research' }, new AbortController().signal);

    expect(result.ok).toBe(true);
    expect(result.truncated).toBe(true);
    expect(String(result.summary).length).toBeLessThanOrEqual(MAX_SUBAGENT_SUMMARY_CHARS);
    expect(String(result.summary)).toContain('сокращено');
  });

  it('propagates parent abort to running child subagents', async () => {
    let childAborted = false;
    const fetchRequest = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.messages[0]?.role === 'system' && String(body.messages[0].content).startsWith('Ты ')) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            childAborted = true;
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        });
      }
      return sse({
        finish_reason: 'tool_calls',
        delta: {
          tool_calls: [{ index: 0, id: 's1', type: 'function', function: { name: 'run_subagent', arguments: JSON.stringify({ role: 'research', title: 'Wait', prompt: 'Hold' }) } }],
        },
      });
    });
    const { input, events, runner } = makeRunner(fetchRequest);
    runner.start(input, fixtureConnection, 'chat');
    await vi.waitFor(() => expect(fetchRequest).toHaveBeenCalledTimes(2));
    runner.stop({ sessionId: input.sessionId, runId: input.runId });
    await vi.waitFor(() => expect(childAborted).toBe(true));
    await vi.waitFor(() => expect(events.some((e) => e.type === 'subagent' && e.subagent.status === 'cancelled')).toBe(true));
    expect(events.some((e) => e.type === 'cancelled')).toBe(true);
  });

  it('counts subagent usage toward parent taskTokens limit', async () => {
    const fetchRequest = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.messages[0]?.role === 'system' && String(body.messages[0].content).startsWith('Ты ')) {
        return sse({ delta: { content: 'Done' }, finish_reason: 'stop', usage: { prompt_tokens: 4000, completion_tokens: 2000 } });
      }
      if (body.messages.every((m: { role: string }) => m.role !== 'tool')) {
        return sse({
          finish_reason: 'tool_calls',
          delta: {
            tool_calls: [{ index: 0, id: 's1', type: 'function', function: { name: 'run_subagent', arguments: JSON.stringify({ role: 'explorer', title: 'Costly', prompt: 'Scan' }) } }],
          },
          usage: { prompt_tokens: 100, completion_tokens: 50 },
        });
      }
      return sse({ delta: { content: 'Should not happen' }, finish_reason: 'stop' });
    });
    const { input, events, runner } = makeRunner(fetchRequest);
    runner.start(input, {
      ...fixtureConnection,
      limits: { responseSeconds: 30, backgroundSeconds: 10, modelRequests: 10, toolCalls: 10, taskTokens: 5000 },
    }, 'agent', new ProjectTools(process.cwd()));
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', reason: 'agent-limit' }));
    expect(fetchRequest).toHaveBeenCalledTimes(2);
  });
});

it('routes assigned writes to a separate provider without giving Main or coder a terminal', async () => {
  const seen: string[] = [];
  const fetchRequest = vi.fn<typeof fetch>(async (url, init) => {
    const body = JSON.parse(String(init?.body));
    seen.push(body.model);
    const tools = JSON.stringify(body.tools);
    if (body.model === 'writer') {
      expect(String(url)).toContain('child.invalid');
      expect(tools).toContain('propose_edit');
      expect(tools).not.toContain('run_terminal');
      expect(tools).not.toContain('run_subagent');
    } else {
      expect(tools).not.toContain('propose_edit');
      expect(tools).not.toContain('run_terminal');
    }
    if (seen.length === 1) return sse({ delta: { tool_calls: [{ index: 0, id: 'sub', type: 'function',
      function: { name: 'run_subagent', arguments: JSON.stringify({ role: 'coder', title: 'Code', prompt: 'Do it' }) },
    }] }, finish_reason: 'tool_calls' });
    return sse({ delta: { content: 'Done' }, finish_reason: 'stop' });
  });
  const { input, events, runner } = makeRunner(fetchRequest);
  const target = { provider: 'other', model: 'writer' };
  runner.start(input, { ...fixtureConnection, subagents: { enabled: true, team: {
    assignments: { coder: target, executor: target },
    resolve: async () => ({ key: null, baseURL: 'https://child.invalid/v1' }),
  } } }, 'agent', new ProjectTools(process.cwd()));
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('done'), { timeout: 5000 });
  expect(seen).toEqual(['main-model', 'writer', 'main-model']);
  expect(events.some(e => e.type === 'subagent' && e.subagent.status === 'done')).toBe(true);
});
