import { z } from 'zod';

export const DEFAULT_LIMITS = {
  responseSeconds: 60,
  backgroundSeconds: 15,
  modelRequests: 1000,
  toolCalls: 1000,
};
export type RunLimits = typeof DEFAULT_LIMITS & { contextTokens?: number; taskTokens?: number; budgetRub?: number; rateRub?: number };

export const maximum: Required<RunLimits> = {
  budgetRub: 1000000, rateRub: 100000000,
  contextTokens: 2000000, taskTokens: 100000000,
  responseSeconds: 1800,
  backgroundSeconds: 300,
  modelRequests: 1000,
  toolCalls: 1000,
};

const limit = (key: keyof RunLimits) => z.number().int().min(1).max(maximum[key]);
export const runLimitsSchema = z.object({
  budgetRub: limit('budgetRub').optional(), rateRub: limit('rateRub').optional(),
  contextTokens: limit('contextTokens').optional(), taskTokens: limit('taskTokens').optional(),
  responseSeconds: limit('responseSeconds'),
  backgroundSeconds: limit('backgroundSeconds'),
  modelRequests: limit('modelRequests'),
  toolCalls: limit('toolCalls'),
}).strict().refine(v => !v.budgetRub || !!v.rateRub);
