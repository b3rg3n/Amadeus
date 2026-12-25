import { z } from 'zod';
import { dataCommand, type AccountData } from './account-data';

export type Suggestion = { owner: string; sessionId: string; key: string; value: string; previous?: string };
const password = z.string().min(12).max(256);
const credentials = { email: z.string().trim().email().max(254), password };
export const avatarPixels = z.string().length(87384).regex(/^[A-Za-z0-9+/]+==$/);
export const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('remember'), owner: z.uuid(), key: z.string().min(1).max(256), value: z.string().min(1).max(240), previous: z.string().max(8192).optional() }),
  z.object({ action: z.literal('memory'), smart: z.boolean().optional(), owner: z.uuid(), enabled: z.boolean() }),
  z.object({ action: z.literal('auto-sync'), enabled: z.boolean() }),
  z.object({ action: z.literal('batch-upload'), owner: z.uuid(), id: z.uuid(), last: z.uuid() }),
  z.object({ action: z.literal('avatar'), pixels: avatarPixels.nullable() }),
  z.object({ action: z.literal('data'), request: dataCommand }),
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
  memory?: { smart: boolean; enabled: boolean; error?: string };
  batchResult?: 'saved' | 'changed' | 'conflict' | 'invalid';
  sync?: { owner: string; enabled: boolean; pending: number; error?: string; tracked: Record<string, string> };
  data?: AccountData;
  user?: z.infer<typeof profile> & { pixels?: string };
  sessions?: z.infer<typeof sessions>;
  message?: string;
};
