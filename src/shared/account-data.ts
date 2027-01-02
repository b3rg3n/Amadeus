import { journalSchema } from './agent-journal';
import { z } from 'zod';
import { mediaKindSchema } from './attachment';

export type FactChange = { key: string; before?: string; after?: string; date: number };
const id = z.uuid();
const amount = z.int().nonnegative().nullish().transform(v => v ?? undefined).optional();
export const expenseRows = z.array(z.object({
  id: z.string().min(1).max(160), model: z.string().min(1).max(256), createdAt: z.iso.datetime({ offset: true }),
  cost: z.number().nullish().transform(v => v ?? undefined).optional(), inputTokens: amount, outputTokens: amount, totalTokens: amount,
})).max(100);
const required = (max: number) => z.string().max(max).refine(s => !!s.trim());
export const mediaConsentSchema = z.object({
  images: z.boolean(),
  documents: z.boolean(),
  audio: z.boolean(),
  journal: z.boolean().optional(),
});
export type MediaConsent = z.infer<typeof mediaConsentSchema>;
export const DEFAULT_MEDIA_CONSENT: MediaConsent = { images: false, documents: false, audio: false };
export const mediaQuotaSchema = z.object({
  usedBytes: z.number().int().nonnegative(),
  quotaBytes: z.number().int().positive(),
  fileLimitBytes: z.number().int().positive(),
  count: z.number().int().nonnegative(),
});
export type MediaQuota = z.infer<typeof mediaQuotaSchema>;
export const mediaItemSchema = z.object({
  id,
  name: z.string().min(1).max(255),
  kind: mediaKindSchema,
  contentType: z.string().min(1).max(128),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9A-F]{64}$/),
  createdAt: z.string(),
  messageId: id.nullish(),
  sessionId: id.nullish(),
});
export type MediaItem = z.infer<typeof mediaItemSchema>;
export const syncAttachmentSchema = z.object({
  id,
  name: z.string().min(1).max(255),
  kind: mediaKindSchema,
  contentType: z.string().min(1).max(128),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9A-F]{64}$/),
});
export type SyncAttachment = z.infer<typeof syncAttachmentSchema>;
export const fields = z.object({
  name: required(80), avatar: z.string().max(2048), systemPrompt: z.string().max(65536),
  facts: z.record(required(256), z.string().max(8192)).refine(f => Object.keys(f).length <= 500),
});
const chat = z.object({ title: required(512) });
const message = z.object({ userName: required(128), message: required(524288) });
export const serviceLabels = {
  plusvibe: 'PlusVibeAPI', polza: 'Polza.ai', refuseless: 'Refuseless', zai: 'Z.AI API', 'zai-coding': 'Z.AI Coding Plan',
};
export const cloudService = z.union([z.enum(Object.keys(serviceLabels) as (keyof typeof serviceLabels)[]),
  z.string().regex(/^openai:[a-f0-9]{64}$/).transform(value => value as `openai:${string}`)]);
export type CloudService = z.output<typeof cloudService>;
export function serviceLabel(service: CloudService) {
  return service in serviceLabels ? serviceLabels[service as keyof typeof serviceLabels] : `OpenAI API · ${service.slice(7, 17)}`;
}
const provider = z.object({ service: cloudService.optional(), name: required(128), key: z.string().max(8192).optional() });
const model = z.string().trim().min(1).max(1024);
const preferences = z.object({ favorites: model.array().max(500).refine(ids => new Set(ids).size === ids.length),
  backgroundModel: model.nullable(), preferencesVersion: id.nullable() });
export const rows = {
  sessions: chat.extend({ id, syncKey: id.nullish(), lastRunId: id.nullish(), createdAt: z.string(), updatedAt: z.string() }),
  messages: message.extend({ id, role: z.string().nullish(), sessionId: id, timestamp: z.string() }),
  providers: provider.omit({ key: true }).extend({ id, service: cloudService.nullish(), hasKey: z.boolean(),
    ...preferences.partial().shape, favorites: preferences.shape.favorites.nullish() }),
};
const target = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sessions') }),
  z.object({ kind: z.literal('providers') }),
  z.object({ kind: z.literal('messages'), sessionId: id }),
]);
const write = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sessions'), body: chat }),
  z.object({ kind: z.literal('messages'), sessionId: id, body: message }),
  z.object({ kind: z.literal('providers'), body: provider }),
]);
export const snapshot = z.object({
  retiredHead: id.nullish(),
  revision: z.string().regex(/^[1-9]\d{0,18}$/).optional(), updatedAt: z.iso.datetime().optional(),
  syncKey: id, title: required(120),
  turns: z.array(z.object({
    runId: id, providerId: z.union([id, z.literal('plusvibe')]), modelId: z.string().max(1024).nullish(),
    prompt: z.string().max(524288), answer: z.string().max(524288),
    outcome: z.enum(['prompt','pending','empty','interrupted','cancelled','error','balance','network','quota','timeout','rate-limited','context-limit','agent-limit']).nullish(),
    journal: journalSchema.optional(),
    attachments: z.array(syncAttachmentSchema).max(20).optional(),
  }).refine(t => !!t.outcome || !!t.answer.trim())).min(1).max(2000)
    .refine(turns => new Set(turns.map(t => t.runId)).size === turns.length),
});
export type Snapshot = z.infer<typeof snapshot>;
const revision = z.string().regex(/^[1-9]\d{0,18}$/);
export const chatChange = z.object({ id, syncKey: id, revision, title: required(120).nullish(), lastRunId: id.nullish(),
  removed: z.boolean(), everywhere: z.boolean() }).refine(c => c.removed || !!c.title);
export type ChatChange = z.infer<typeof chatChange>;
export const notesSchema = z.object({ architecture: z.string().max(2048), conventions: z.string().max(2048),
  progress: z.string().max(2048), plans: z.string().max(2048) });
export const projectList = z.array(z.object({ id, name: required(120) }));
const draft = notesSchema.extend({ name: required(120), chats: z.array(id).max(500), revision: id.nullable() });
export const cloudProject = draft.extend({ id, revision: id });
export type CloudProject = z.infer<typeof cloudProject>;
export const dataCommand = z.discriminatedUnion('op', [
  z.object({ op: z.literal('changes'), owner: id, after: z.union([revision, z.literal('0')]) }),
  z.object({ op: z.literal('delete-everywhere'), owner: id, id, revision }),
  preferences.extend({ op: z.literal('model-preferences'), service: cloudService, owner: id, id, verify: z.boolean().optional() }),
  z.object({ op: z.literal('copy-key'), service: cloudService, owner: id,
    replace: z.object({ id, name: required(128) }).optional() }),
  z.object({ op: z.literal('restore-key'), service: cloudService, owner: id, id, password: z.string().min(1).max(256) }),
  z.object({ op: z.literal('rename-chat'), owner: id, id, expectedTitle: required(120), title: required(120) }),
  z.object({ op: z.literal('upload'), id }),
  z.object({ op: z.literal('replace-cloud'), owner: id, id, syncKey: id, revision, updatedAt: z.iso.datetime() }),
  z.object({ op: z.literal('projects'), owner: id, id: id.optional(), value: draft.optional() }),
  z.object({ op: z.literal('compare'), owner: id, id }),
  z.object({ op: z.literal('download'), id }),
  z.object({ op: z.literal('pull'), owner: id, syncKey: id, id, localId: id.optional(), projectId: id.optional(), revision: revision.optional() }),
  z.object({ op: z.literal('profile'), body: fields.optional(),
    organization: z.object({ categories: z.array(z.tuple([z.string().max(256), z.string().trim().max(48)])).max(500),
      track: z.boolean(), clear: z.boolean() }).optional() }),
  z.object({ op: z.literal('expenses'), owner: id, provider: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), currency: z.string().regex(/^[A-Z]{3}$/), dateFrom: z.iso.datetime(), dateTo: z.iso.datetime(), offset: z.int().nonnegative(), entries: expenseRows.optional() }),
  z.object({ op: z.literal('media-quota'), owner: id }),
  z.object({ op: z.literal('media-list'), owner: id, offset: z.int().min(0).max(2147483647) }),
  z.object({ op: z.literal('media-delete'), owner: id, id }),
  z.object({ op: z.literal('media-download'), owner: id, sessionId: id, runId: id, mediaId: id }),
  z.object({ op: z.literal('list'), target, offset: z.int().min(0).max(2147483647) }),
  z.object({ op: z.literal('delete'), target, id }),
  z.object({ op: z.literal('save'), target: write, id: id.optional() }),
]);
export const pageSize = 25;
export type DataCommand = z.infer<typeof dataCommand>;
export type Target = z.infer<typeof target>;
export type Row = z.infer<(typeof rows)[keyof typeof rows]>;
export type ProfileFields = z.infer<typeof fields>;
export type AccountData = {
  projects?: z.infer<typeof projectList>;
  project?: CloudProject;
  comparison?: Snapshot;
  conflict?: boolean;
  changes?: ChatChange[];
  imported?: import('./workspace').Session;
  uploaded?: number;
  skipped?: number;
  uploadedMedia?: number;
  profile?: ProfileFields;
  organization?: { categories: [string, string][]; track: boolean; history: FactChange[] };
  items?: Row[];
  saved?: Row;
  expenses?: import('./generations').Generation[];
  mediaQuota?: MediaQuota;
  mediaItems?: MediaItem[];
};
