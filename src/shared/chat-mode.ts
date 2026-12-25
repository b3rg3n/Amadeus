import { z } from 'zod';

export const chatModeSchema = z.enum(['chat', 'web', 'plan', 'agent', 'commands']);
export type ChatMode = z.infer<typeof chatModeSchema>;

export const autoApprovalSchema = z.enum(['ask', 'edits', 'commands', 'deletions', 'all']);
export type AutoApproval = z.infer<typeof autoApprovalSchema>;

export function supportsWebSearch(mode?: ChatMode): boolean {
  return mode === 'chat' || mode === 'web' || mode === 'agent';
}

export function usesProjectTools(mode?: ChatMode): boolean {
  return mode === 'plan' || mode === 'agent';
}
