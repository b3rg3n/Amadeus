import { z } from 'zod';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import type { PlusVibePriceVariant, PlusVibePricing } from '../shared/plusvibe-pricing';
import { requestPlusVibeBilling } from './plusvibe-billing-request';

const variantSchema = z.object({
  addressAs: z.string().min(1),
  pinAs: z.string().min(1).nullish(),
  providerAlias: z.string().min(1).nullish(),
  isDefault: z.boolean().optional(),
  inputRub: z.number().nonnegative(),
  outputRub: z.number().nonnegative(),
}).transform((variant): PlusVibePriceVariant => ({
  addressAs: variant.addressAs,
  pinAs: variant.pinAs ?? undefined,
  providerAlias: variant.providerAlias ?? undefined,
  isDefault: variant.isDefault ?? false,
  inputPerMillion: variant.inputRub,
  outputPerMillion: variant.outputRub,
}));

const modelSchema = z.object({ model: z.string().min(1), variants: z.array(variantSchema.optional().catch(undefined)) });
const pricingSchema = z.object({
  currency: z.enum(['RUB', 'USD']),
  data: z.array(modelSchema.optional().catch(undefined)),
}).transform(({ currency, data }): PlusVibePricing => ({
  currency,
  models: data.filter((entry) => entry !== undefined).map(({ model, variants }) => ({
    model, variants: variants.filter((variant) => variant !== undefined),
  })),
}));

export async function listPlusVibePricing(
  key: string | undefined, signal: AbortSignal, fetchRequest = globalThis.fetch,
): Promise<PlusVibePricing | undefined> {
  if (!key || signal.aborted) return;
  const pricing = await requestPlusVibeBilling(fetchRequest, `${PLUSVIBE_PROFILE.baseURL}/pricing`, key, signal, pricingSchema);
  if (!signal.aborted) return pricing;
}
