import { useMemo, useState } from 'react';
import type { Session } from '../../shared/workspace';
import type { ConnectionProfile } from '../../shared/connections';
import type { ModelCatalogResult } from '../../shared/model-catalog';
import { generationKey } from '../../shared/settings';
import { readFavorites, resolveModel, toggleFavorite } from './model-default';
import { uploadModels } from './model-sync';
import type { useWorkspace } from './use-workspace';

interface ChatModelOptions {
  activeProfile?: ConnectionProfile;
  session?: Session;
  owner?: string;
  backgroundId: string;
  updatePreferences: ReturnType<typeof useWorkspace>['updatePreferences'];
}

export function useChatModel({ activeProfile, session, owner, backgroundId, updatePreferences }: ChatModelOptions) {
  const [modelCatalog, setCatalog] = useState<ModelCatalogResult>();
  const [modelRefresh, setModelRefresh] = useState(0);
  const providerId = activeProfile?.id ?? '';
  const preferences = session?.preferences?.[providerId];
  const rememberedModel = preferences?.modelId ?? (session?.providerId === providerId ? session.modelId || undefined : undefined);
  const catalog = modelCatalog?.ok ? modelCatalog.models : [];
  const local = activeProfile?.fields === 'local';
  const [defaultRevision, refreshDefault] = useState(0);
  const favorites = useMemo(() => readFavorites(providerId), [providerId, defaultRevision]);
  const defaultId = catalog.length ? favorites.find(id => catalog.some(m => m.id === id)) : favorites[0];
  const modelId = activeProfile?.fields === 'openai' && rememberedModel ? rememberedModel
    : resolveModel(catalog, rememberedModel, defaultId ?? '', local, !!activeProfile?.manualModel);
  const optionsKey = generationKey(providerId, modelId);

  function changeFavorite(id: string) {
    if (!session || !providerId || !id) return;
    const next = toggleFavorite(providerId, favorites, id);
    const backgroundModel = backgroundId || null;
    void uploadModels(owner, providerId, { favorites, backgroundModel }, { favorites: next, backgroundModel });
    refreshDefault(n => n + 1);
    if (!local && modelId && rememberedModel !== modelId) {
      updatePreferences(session.id, providerId, { modelId });
    }
  }

  return {
    modelCatalog, setCatalog, modelRefresh, setModelRefresh, catalog, favorites, changeFavorite,
    modelId, selectedModel: catalog.find(item => item.id === modelId), optionsKey, refreshDefault
  };
}
