import type { ChatCompletionFunctionTool } from 'openai/resources/chat/completions';
import { z } from 'zod';
import { skillIdSchema } from '../shared/skills';
import type { AgentContext } from './agent/types';

export const readSkillSchema = z.strictObject({
  skill_id: skillIdSchema,
  reference: z.string().regex(/^references\/[a-zA-Z0-9._-]+\.md$/).optional(),
});

export const readSkillTool: ChatCompletionFunctionTool = {
  type: 'function',
  function: {
    name: 'read_skill',
    description: 'Load full instructions for an enabled skill listed in <available_skills>, or read one of its markdown files from references/.',
    parameters: z.toJSONSchema(readSkillSchema),
  },
};

export async function handleReadSkill(ctx: AgentContext, input: unknown): Promise<string> {
  const parsed = readSkillSchema.safeParse(input);
  if (!parsed.success) {
    return JSON.stringify({ error: 'Некорректные аргументы read_skill.' });
  }
  const reader = ctx.run.skillsReader;
  if (!reader) {
    return JSON.stringify({ error: 'Скиллы недоступны в этом запуске.' });
  }
  try {
    const result = await ctx.invokeTool(ctx.run.ids, 'read_skill', async (signal) => {
      signal.throwIfAborted();
      const loaded = await reader(parsed.data.skill_id, parsed.data.reference);
      signal.throwIfAborted();
      return loaded;
    });
    return JSON.stringify(result);
  } catch (error) {
    return JSON.stringify({ error: error instanceof Error ? error.message : 'Не удалось загрузить скилл.' });
  }
}
