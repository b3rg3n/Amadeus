import { z } from 'zod';

export const generationsQuerySchema = z.object({
  page: z.int().positive(),
  dateFrom: z.iso.datetime(),
  dateTo: z.iso.datetime(),
}).refine(({ dateFrom, dateTo }) => Date.parse(dateFrom) <= Date.parse(dateTo));

export type GenerationsQuery = z.infer<typeof generationsQuerySchema>;

export interface Generation {
  id: string;
  createdAt: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  costRub?: number;
}

export type GenerationsResult =
  | { ok: true; entries: Generation[]; hasMore: boolean }
  | { ok: false; reason: 'no-key' | 'unavailable' };
