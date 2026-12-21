import { z } from 'zod';

export const chatModeSchema = z.enum(['chat', 'plan', 'agent']);
export type ChatMode = z.infer<typeof chatModeSchema>;
