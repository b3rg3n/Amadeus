import { z } from 'zod';
import type { ModelInfo } from '../../shared/model-catalog';

export const limit = z.number().int().positive().optional().catch(undefined);
export const capability = z.boolean().optional().catch(undefined);
export const label = z.string().trim().min(1).optional().catch(undefined);
export const commonCapabilities = {
  vision: capability, reasoning: capability, streaming: capability, web_search: capability,
  tool_calling: capability,
};

// Keep insertion order. Conflicting flags for one ID must never override a denial.
export function mergeModel(models: Map<string, ModelInfo>, model: ModelInfo) {
  const existing = models.get(model.id);
  if (!existing) {
    models.set(model.id, model);
    return;
  }
  if (existing.name === existing.id) existing.name = model.name;
  for (const key of ['contextWindow', 'maxOutputTokens'] as const) {
    const value = model[key];
    if (value !== undefined) existing[key] = Math.min(existing[key] ?? value, value);
  }
  for (const key of Object.keys(model.capabilities) as (keyof ModelInfo['capabilities'])[]) {
    const value = model.capabilities[key];
    if (value !== undefined) existing.capabilities[key] = value && existing.capabilities[key] !== false;
  }
}
