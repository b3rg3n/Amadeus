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
export const MAX_MODEL_REQUESTS = 1000;
export const MAX_TOOL_CALLS = 1000;

export type ChatError = 'no-key' | 'unauthorized' | 'forbidden' | 'rate-limited' | 'network' | 'unavailable' | 'agent-limit';

export const chatActivitySchema = z.object({
  tool: z.object({ details: z.string().max(6000), failed: z.boolean() }).optional(),
  text: z.string().max(1024),
  time: z.iso.datetime(),
  // UTF-16 position in the accumulated answer. Older logs precede the whole answer.
  offset: z.number().int().nonnegative().optional(),
});
export type ChatActivity = z.infer<typeof chatActivitySchema>;

export type ChatEvent = RunIdentity & (
  | { type: 'text'; text: string }
  | { type: 'usage'; inputTokens: number; outputTokens: number }
  | { type: 'activity'; activity: ChatActivity }
  | { type: 'editPreview'; preview: EditPreview }
  | { type: 'editOutcome'; path: string; outcome: EditOutcome }
  | { type: 'done' }
  | { type: 'cancelled' }
  | { type: 'error'; reason: ChatError }
);
