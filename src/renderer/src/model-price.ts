import type { PlusVibePriceVariant, PlusVibePricing } from '../../shared/plusvibe-pricing';

function splitId(id: string) {
  const separator = id.indexOf(':');
  return separator === -1 ? { model: id, route: '' } : { model: id.slice(0, separator), route: id.slice(separator) };
}

export function findModelPrice(pricing: PlusVibePricing, id: string): PlusVibePriceVariant | undefined {
  const { model, route } = splitId(id);
  const exact = pricing.models.filter((entry) => entry.model === model);
  // The model list may prefix a vendor while the pricing catalog uses a bare ID.
  const candidates = exact.length ? exact : pricing.models.filter((entry) => (
    (!model.includes('/') || !entry.model.includes('/')) && entry.model.split('/').at(-1) === model.split('/').at(-1)
  ));
  if (candidates.length !== 1) return;

  const matches = candidates[0].variants.filter((variant) => {
    if (route) return [variant.addressAs, variant.pinAs].some((address) => address && splitId(address).route === route);
    return variant.isDefault;
  });
  if (matches.length === 1) return matches[0];
}
