import { delegated } from './team';
import type { AgentContext } from './types';
import type { ChatCompletionMessageFunctionToolCall } from 'openai/resources/chat/completions';
import { isProjectToolName } from '../project-tools';
import { webSearchTool } from '../web-search';
import { handleTerminal } from './terminal-handler';
import { handleProject } from './project-handler';
import { handleWeb } from './web-handler';
import { handleReadSkill } from '../skills-tool';
import { handleRunSubagent } from './subagent';

export async function executeTool(ctx: AgentContext, call: ChatCompletionMessageFunctionToolCall): Promise<string> {
  const { name, arguments: raw } = call.function;
  const owner = delegated(ctx.run.team, name);
  if (owner) return JSON.stringify({ error: `Используй run_subagent: ${owner}` });
  if (ctx.run.toolsOverride && !ctx.run.toolsOverride.some(tool => tool.function.name === name)) {
    return JSON.stringify({ error: 'Инструмент недоступен субагенту' });
  }
  const terminal = name === 'run_terminal' || name === 'run_command';
  const web = name === 'web_fetch' || name === webSearchTool.function.name;
  const skill = name === 'read_skill';
  const subagent = name === 'run_subagent';
  if (!terminal && !web && !skill && !subagent && !isProjectToolName(name)) {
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
  if (skill) return handleReadSkill(ctx, input);
  if (subagent) return handleRunSubagent(ctx, input);
  return handleProject(ctx, name, input);
}
