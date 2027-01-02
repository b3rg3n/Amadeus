import { searchLimitsSchema, searchEngineSchema } from './search-settings';
import { providerErrors } from './provider-errors';
import { journalSchema } from './agent-journal';
import { z } from 'zod';
import { attachmentsSchema } from './attachment';
import { chatActivitySchema, type ChatError } from './chat';
import { modelIdSchema } from './compatible-provider';
import { PLUSVIBE_PROFILE } from './plusvibe';
import { autoApprovalSchema, chatModeSchema, supportsWebSearch } from './chat-mode';
import { skillIdSchema } from './skills';

export const LOCAL_PROJECT_ID = '00000000-0000-4000-8000-000000000000';
export const sessionTitleSchema = z.string().trim().min(1).max(120);
export const projectMemorySchema = z.strictObject({
  enabled: z.boolean(), architecture: z.string().max(2048), conventions: z.string().max(2048),
  progress: z.string().max(2048), plans: z.string().max(2048),
});
export const changeProjectSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('hide'), projectId: z.uuid() }),
  z.strictObject({ action: z.literal('memory'), projectId: z.uuid(), memory: projectMemorySchema }),
]);
export type ProjectChange = z.infer<typeof changeProjectSchema>;
export const projectSchema = z.object({ versions: z.array(z.object({ at: z.iso.datetime(), notes: projectMemorySchema })).max(10).optional(), hidden: z.boolean().optional(), memory: projectMemorySchema.optional(), id: z.uuid(), name: z.string().min(1), path: z.string().min(1).nullable() });
export const selectionSchema = z.object({ projectId: z.uuid(), sessionId: z.uuid().nullable() });
export const sessionIdSchema = z.uuid();
export const renameSessionSchema = z.object({ sessionId: sessionIdSchema, title: sessionTitleSchema });
const providerIdSchema = z.union([z.literal(PLUSVIBE_PROFILE.id), z.uuid()]);
const preferencesSchema = z.strictObject({
  modelId: z.string().max(1024).optional(),
  mode: chatModeSchema.optional(),
  autoApproval: autoApprovalSchema.optional(),
});
export const updatePreferencesSchema = z.strictObject({
  sessionId: sessionIdSchema, providerId: providerIdSchema, changes: preferencesSchema,
});
export type UpdatePreferences = z.infer<typeof updatePreferencesSchema>;
export const startSessionChatSchema = z.object({
  computerUse: z.boolean().optional(),
  sharedHistory: z.boolean().optional(),
  sessionId: sessionIdSchema, runId: z.uuid(), providerId: providerIdSchema.optional(),
  mode: chatModeSchema.optional(), webSearch: searchEngineSchema.optional(), searchLimits: searchLimitsSchema.optional(), autoApproval: autoApprovalSchema.optional(),
  modelId: modelIdSchema, prompt: z.string(), attachments: attachmentsSchema.optional(),
  pinnedSkills: z.array(skillIdSchema).max(5).optional(),
}).refine(({ prompt, attachments }) => Boolean(prompt.trim() || attachments?.length))
  .refine(({ mode, webSearch }) => !webSearch || supportsWebSearch(mode));

const chatErrorSchema = z.enum([...providerErrors, 'agent-limit'] satisfies ChatError[]);
export const sessionSchema = z.object({
  id: sessionIdSchema,
  appliedFeed: z.object({ owner: z.uuid(), revision: z.string() }).optional(),
  cacheOwner: z.uuid().optional(),
  artifactChat: z.boolean().optional(),
  restoredFrom: z.string().optional(),
  syncKey: z.uuid().optional(),
  projectId: z.uuid(),
  providerId: z.string().min(1),
  modelId: z.string(),
  preferences: z.record(z.string(), preferencesSchema).optional(),
  title: sessionTitleSchema,
  titleSource: z.enum(['manual', 'preview', 'generated']).optional(),
  updatedAt: z.iso.datetime(),
  turns: z.array(z.object({
    sharedHistory: z.boolean().optional(),
    runId: z.uuid(),
    providerId: providerIdSchema.optional(),
    mode: chatModeSchema.optional(),
    prompt: z.string(),
    attachments: attachmentsSchema.optional(),
    answer: z.string(),
    modelId: z.string().optional(),
    usage: z.object({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative() }).optional(),
    cloudJournal: journalSchema.optional(),
    activity: z.array(chatActivitySchema).optional(),
    status: z.enum(['prompt', 'running', 'done', 'cancelled', 'error', 'interrupted']),
    error: chatErrorSchema.optional(),
  })),
});

export type Project = z.infer<typeof projectSchema>;
export type Session = z.infer<typeof sessionSchema>;
export type Selection = z.infer<typeof selectionSchema>;
export type StartSessionChat = z.infer<typeof startSessionChatSchema>;
export interface Workspace {
  projects: Project[];
  sessions: Session[];
  selection: Selection;
  skippedSessions: number;
}
