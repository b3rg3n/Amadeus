import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatRunner } from './chat-runner';
import { streamOpenAIChat } from './openai-chat';
import { LocalRules, readProjectRules } from './project-rules';
import { ProjectTools } from './project-tools';

let base: string;
let root: string;
beforeEach(async () => {
  // Match the canonical root used by readProjectRules and ProjectTools, including Windows short temp paths.
  base = await realpath(mkdtempSync(join(tmpdir(), 'amadeus-rules-')));
  root = join(base, 'workspace');
  for (const dir of ['client/src', 'api', 'node_modules', 'dist']) mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, 'client/AGENTS.md'), 'CLIENT_MARKER');
  writeFileSync(join(root, 'client/CLAUDE.md'), 'IGNORE_MARKER');
  writeFileSync(join(root, 'client/src/CLAUDE.md'), 'SRC_MARKER');
  writeFileSync(join(root, 'api/AGENTS.md'), 'API_MARKER');
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

it('indexes only eligible scopes without injecting siblings or following junctions', async () => {
  for (const dir of ['dist', 'node_modules', '..']) writeFileSync(join(root, dir, 'AGENTS.md'), 'EXCLUDED');
  symlinkSync(base, join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  const { info, prompt } = await readProjectRules(root, true);
  expect(info.nested).toEqual(['api/AGENTS.md', 'client/AGENTS.md', 'client/src/CLAUDE.md']);
  expect(prompt).toContain('client/AGENTS.md');
  expect(prompt).not.toContain('MARKER');
  expect((await readProjectRules(root, false)).prompt).toBe('');
  const local = new LocalRules(root);
  expect(await local.load(['link/x', 'dist/x'])).toEqual([]);
  await expect(local.load(['node_modules/x'])).rejects.toThrow();
  await expect(local.load(['../file'])).rejects.toThrow();
  expect(await local.load(['client\\src\\x'])).toEqual(['client/AGENTS.md', 'client/src/CLAUDE.md']);
  expect(local.publish()).toMatch(/CLIENT_MARKER[\s\S]*SRC_MARKER/);
  expect(local.publish()).not.toMatch(/API_MARKER|IGNORE_MARKER|EXCLUDED/);
  expect(await local.load(['client/src/y'])).toEqual([]);
});

it('bounds UTF-8 reads and checks both sides of a move before publishing', async () => {
  writeFileSync(join(root, 'AGENTS.md'), 'я'.repeat(40000));
  const { info, prompt } = await readProjectRules(root, true);
  expect(info.truncated).toBe(true);
  expect(prompt.length).toBeLessThan(18000);
  const local = new LocalRules(root);
  const paths = ['api/file', 'client/file'];
  expect(await local.load(paths)).toHaveLength(2);
  expect(await local.load(paths)).toHaveLength(2);
  expect(local.publish().match(/CLIENT_MARKER/g)).toHaveLength(1);
});

it('defers an auto-approved create until the next request contains the scoped instructions', async () => {
  const target = join(root, 'client/test.txt');
  const { prompt } = await readProjectRules(root, true);
  const requests: string[] = [];
  const before: boolean[] = [];
  const http = vi.fn<typeof fetch>(async (_, init) => {
    requests.push(String(init?.body));
    before.push(existsSync(target));
    const done = requests.length >= 3;
    const delta = done ? { content: 'OK' } : { tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
      function: { name: 'create_file', arguments: JSON.stringify({ path: 'client/test.txt', content: 'ok' }) } }] };
    const choices = [{ index: 0, delta, finish_reason: done ? 'stop' : 'tool_calls' }];
    return new Response(`data: ${JSON.stringify({ choices })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  });
  const runner = new ChatRunner(() => {}, (key, request, signal, _, url, round) =>
    streamOpenAIChat(key, request, signal, http, url, round));
  runner.start({ sessionId: randomUUID(), runId: randomUUID(), modelId: 'test', skillsPrompt: prompt,
    messages: [{ role: 'user', content: 'create' }] }, { key: 'test', baseURL: 'https://example.invalid/v1',
    rulesSource: { root, prompt } }, 'agent', new ProjectTools(root), false, 'edits');
  await vi.waitFor(() => expect(runner.running).toBe(false));
  expect(before).toEqual([false, false, true]);
  expect(requests[0]).not.toContain('CLIENT_MARKER');
  expect(requests[1]).toContain('CLIENT_MARKER');
  expect(requests[2]).not.toContain('API_MARKER');
  expect(readFileSync(target, 'utf8')).toBe('ok');
});
