import { z } from 'zod';

export const chatModeSchema = z.enum(['chat', 'web', 'plan', 'agent']);
export type ChatMode = z.infer<typeof chatModeSchema>;

export function usesProjectTools(mode?: ChatMode): boolean {
  return mode === 'plan' || mode === 'agent';
}
