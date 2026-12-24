export interface ModelInfo {
  id: string;
  name: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  // Missing metadata is unknown, not an explicit refusal.
  capabilities: {
    tools?: boolean;
    trainedForTools?: boolean;
    vision?: boolean;
    reasoning?: boolean;
    streaming?: boolean;
    webSearch?: boolean;
  };
}

export type ModelCatalogResult =
  | { ok: true; models: ModelInfo[] }
  | { ok: false; reason: 'no-key' | 'unauthorized' | 'forbidden' | 'rate-limited' | 'network' | 'unavailable' };

export function allowsProjectTools(model: ModelInfo | undefined, local: boolean): boolean {
  return !!model && (local ? model.capabilities.tools !== false : model.capabilities.tools === true);
}
