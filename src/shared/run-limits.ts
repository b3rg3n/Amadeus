import { z } from 'zod';

export const DEFAULT_LIMITS = {
  responseSeconds: 60,
  backgroundSeconds: 15,
  modelRequests: 1000,
  toolCalls: 1000,
};
export type RunLimits = typeof DEFAULT_LIMITS;

export const maximum: RunLimits = {
  responseSeconds: 1800,
  backgroundSeconds: 300,
  modelRequests: 1000,
  toolCalls: 1000,
};

const limit = (key: keyof RunLimits) => z.number().int().min(1).max(maximum[key]);
export const runLimitsSchema = z.object({
  responseSeconds: limit('responseSeconds'),
  backgroundSeconds: limit('backgroundSeconds'),
  modelRequests: limit('modelRequests'),
  toolCalls: limit('toolCalls'),
}).strict();
