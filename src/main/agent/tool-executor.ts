import type { AgentContext } from './types';
import type { ChatCompletionMessageFunctionToolCall } from 'openai/resources/chat/completions';
import { isProjectToolName } from '../project-tools';
import { webSearchTool } from '../web-search';
import { handleTerminal } from './terminal-handler';
import { handleProject } from './project-handler';
import { handleWeb } from './web-handler';

export async function executeTool(ctx: AgentContext, call: ChatCompletionMessageFunctionToolCall): Promise<string> {
  const { name, arguments: raw } = call.function;
  const shelf = ctx.run.artifacts;
  if (name === 'artifact' && shelf && (ctx.run.mode === 'chat' || ctx.run.mode === 'agent')) {
    return ctx.invokeTool(ctx.run.ids, name, () => shelf.tool(raw, ctx.run.ids.runId));
  }
  const terminal = name === 'run_terminal' || name === 'run_command';
  const web = name === 'web_fetch' || name === webSearchTool.function.name;
  if (!terminal && !web && !isProjectToolName(name)) {
    return JSON.stringify({ error: 'Инструмент недоступен' });
  }
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return JSON.stringify({ error: 'Аргументы должны быть корректным JSON' });
  }
  if (terminal) return handleTerminal(ctx, name, input);
  if (web) return handleWeb(ctx, name, input);
  return handleProject(ctx, name, input);
}
