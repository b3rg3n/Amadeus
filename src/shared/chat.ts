import { z } from 'zod';
import { attachmentsSchema } from './attachment';
import type { EditOutcome, EditPreview } from './edit-preview';

export const runIdentitySchema = z.object({ sessionId: z.uuid(), runId: z.uuid() });

export const chatRequestSchema = runIdentitySchema.extend({
  modelId: z.string().min(1),
  messages: z.array(z.discriminatedUnion('role', [
    z.object({ role: z.literal('user'), content: z.string(), attachments: attachmentsSchema.optional() })
      .refine(({ content, attachments }) => Boolean(content.trim() || attachments?.length)),
    z.object({ role: z.literal('assistant'), content: z.string().min(1) }),
  ])).min(1),
});

export type RunIdentity = z.infer<typeof runIdentitySchema>;
export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type ChatMessage = ChatRequest['messages'][number];

export type ChatError = import('./provider-errors').ProviderError | 'agent-limit';

export const chatActivitySchema = z.object({
  tool: z.object({ details: z.string().max(6000), failed: z.boolean(),
    durationMs: z.number().int().nonnegative().optional(), engine: z.string().optional(), results: z.number().int().optional() }).optional(),
  text: z.string().max(1024),
  time: z.iso.datetime(),
  // UTF-16 position in the accumulated answer. Older logs precede the whole answer.
  offset: z.number().int().nonnegative().optional(),
});
export type ChatActivity = z.infer<typeof chatActivitySchema>;

export type SubagentStatus = 'running' | 'done' | 'error' | 'cancelled';

export interface SubagentUpdate {
  id: string;
  role: 'research' | 'explorer' | 'reviewer' | 'general';
  title: string;
  model: string;
  status: SubagentStatus;
  step: string;
  rounds: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  startedAt: string;
  finishedAt?: string;
  summary?: string;
  error?: string;
}

export type ChatEvent = RunIdentity & (
  | { type: 'text'; text: string }
  | { type: 'usage'; cachedTokens?: number; inputTokens: number; outputTokens: number }
  | { type: 'activity'; activity: ChatActivity }
  | { type: 'subagent'; subagent: SubagentUpdate }
  | { type: 'editPreview'; preview: EditPreview }
  | { type: 'editOutcome'; path: string; outcome: EditOutcome }
  | { type: 'done' }
  | { type: 'cancelled' }
  | { type: 'error'; reason: ChatError }
);
