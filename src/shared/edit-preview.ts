import { z } from 'zod';
import { runIdentitySchema } from './chat';

export const editDecisionSchema = runIdentitySchema.extend({ proposalId: z.uuid(), decision: z.enum(['approve', 'reject']) });
export type EditDecision = z.infer<typeof editDecisionSchema>;
export type EditOutcome = 'applied' | 'rejected' | 'conflict' | 'failed';
export interface EditPreview {
  proposalId: string;
  path: string;
  line: number;
  trash?: boolean;
  create?: boolean;
  destination?: string;
  directories?: string[];
  versions?: { before: string; after: string };
  oldText: string;
  newText: string;
}
