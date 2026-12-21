export interface PlusVibePriceVariant {
  addressAs: string;
  pinAs?: string;
  providerAlias?: string;
  isDefault: boolean;
  inputPerMillion: number;
  outputPerMillion: number;
}

export interface PlusVibePricing {
  currency: 'RUB' | 'USD';
  models: { model: string; variants: PlusVibePriceVariant[] }[];
}
