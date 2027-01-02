import { cloudAppearance } from './settings';
import { summaryRequest, summaryPreview, type Notes } from './project-summary';
import { z } from 'zod';
import { dataCommand, mediaConsentSchema, type AccountData, type MediaConsent } from './account-data';

export type ChatTransfer = { owner: string; id: string; direction: 'upload' | 'pull'; progress: number | 'error' | 'done' };
export type Suggestion = { owner: string; sessionId: string; key: string; value: string; previous?: string };
const password = z.string().min(12).max(256);
const credentials = { email: z.string().trim().email().max(254), password };
export const avatarPixels = z.string().length(87384).regex(/^[A-Za-z0-9+/]+==$/);
const fact = z.object({ key: z.string().trim().min(1).max(256), value: z.string().trim().min(1).max(240), previous: z.string().max(8192).optional() });
export type HistoryFact = z.infer<typeof fact>;
export const historyRequest = z.object({ action: z.literal('history-facts'), historyScope: z.string().length(64), owner: z.uuid(), providerId: z.string().min(1), modelId: z.string().min(1), target: z.string().min(1), messages: z.array(z.string().min(1).max(4096)).min(1).max(40).refine(items => JSON.stringify(items).length <= 6000) });
export const historyPreview = historyRequest.omit({ messages: true, historyScope: true }).extend({
  action: z.literal('history-preview'), batches: z.array(historyRequest.shape.messages), reset: z.boolean().optional(),
});
export const wallpaper = z.string().max(800000).regex(/^\/9j\/[A-Za-z0-9+/]+={0,2}$/);
export const rollbackCommand = z.object({
  action: z.literal('rollback'), id: z.uuid(), last: z.uuid(),
  runId: z.uuid(), side: z.enum(['user', 'assistant']), count: z.int().positive(),
  remote: z.object({ owner: z.uuid(), id: z.uuid(), revision: z.string().regex(/^[1-9]\d{0,18}$/) }).optional(),
});
export type Rollback = z.infer<typeof rollbackCommand>;
export const command = z.discriminatedUnion('action', [
  rollbackCommand,
  z.object({ action: z.literal('appearance'), owner: z.uuid(), value: cloudAppearance.optional() }),
  z.object({ action: z.literal('wallpaper'), owner: z.uuid(), jpeg: wallpaper.nullable().optional() }),
  historyRequest, historyPreview, summaryRequest, summaryPreview,
  z.object({ action: z.literal('fact-filter'), owner: z.uuid(), selective: z.boolean(), pins: z.array(z.string().min(1).max(256)).max(500) }),
  z.object({action:z.literal('media-progress'), owner:z.uuid()}),
  z.object({ action: z.literal('remember-history'), owner: z.uuid(), items: z.array(fact).min(1).max(500) }),
  z.object({ action: z.literal('remember'), owner: z.uuid(), key: z.string().min(1).max(256), value: z.string().min(1).max(240), previous: z.string().max(8192).optional() }),
  z.object({ action: z.literal('prompt'), owner: z.uuid(), enabled: z.boolean() }),
  z.object({ action: z.literal('memory'), smart: z.boolean().optional(), owner: z.uuid(), enabled: z.boolean() }),
  z.object({ action: z.literal('media-consent'), owner: z.uuid(), consent: mediaConsentSchema }),
  z.object({ action: z.literal('auto-sync'), enabled: z.boolean() }),
  z.object({ action: z.literal('batch-upload'), owner: z.uuid(), id: z.uuid(), last: z.uuid() }),
  z.object({ action: z.literal('avatar'), pixels: avatarPixels.nullable() }),
  z.object({ action: z.literal('data'), owner: z.uuid().optional(), request: dataCommand }),
  z.object({ action: z.literal('login'), ...credentials }),
  z.object({ action: z.literal('register'), ...credentials, name: z.string().trim().min(1).max(80) }),
  z.object({ action: z.literal('change-password'), currentPassword: password, newPassword: password }),
  z.object({ action: z.enum(['me', 'sessions', 'logout', 'logout-all', 'forget']) }),
]);
export const profile = z.object({ name: z.string(), email: z.string(), isAdmin: z.boolean() });
export const sessions = z.array(z.object({ createdAt: z.string(), expiresAt: z.string(), current: z.boolean() }));
export type AccountCommand = z.infer<typeof command>;
export type AccountState = {
  signedIn: boolean;
  remembered?: boolean;
  summary?: Notes;
  projectProgress?: { ticket: string; next: number; persistent: boolean };
  candidates?: HistoryFact[];
  pendingHistory?: string[][];
  persistentHistory?: boolean;
  historyScope?: string;
  memory?: { filter?: { selective: boolean; pins: string[] }; promptEnabled?: boolean; smart: boolean; enabled: boolean; error?: string };
  appearance?: z.infer<typeof cloudAppearance> | null;
  wallpaper?: string | null;
  batchResult?: 'saved' | 'changed' | 'conflict' | 'invalid';
  sync?: { owner: string; enabled: boolean; pending: number; error?: string; issues: Record<string, { error?: string; pending?: boolean }>; tracked: Record<string, string> };
  mediaProgress?: { current: number; total: number };
  mediaConsent?: MediaConsent;
  data?: AccountData;
  user?: z.infer<typeof profile> & { pixels?: string };
  sessions?: z.infer<typeof sessions>;
  message?: string;
};
