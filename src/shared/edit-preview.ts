import { z } from 'zod';
import { runIdentitySchema } from './chat';

export const editDecisionSchema = runIdentitySchema.extend({ proposalId: z.uuid(), decision: z.enum(['approve', 'reject']) });
export type EditDecision = z.infer<typeof editDecisionSchema>;
export interface EditPreview {
  proposalId: string;
  path: string;
  line: number;
  oldText: string;
  newText: string;
}
