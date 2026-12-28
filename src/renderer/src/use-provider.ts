import { useEffect, useState } from 'react';
import type { Session } from '../../shared/workspace';
import type { useWorkspace } from './use-workspace';
import type { Settings } from '../../shared/settings';
import { restoreConnection, type ConnectionProfile } from '../../shared/connections';
import { useChatModel } from './use-chat-model';

interface ProviderOptions {
  session?: Session;
  owner?: string;
  settings?: Settings;
  updatePreferences: ReturnType<typeof useWorkspace>['updatePreferences'];
}

export function useProvider({ session, owner, settings, updatePreferences }: ProviderOptions) {
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [connections, setConnections] = useState<ConnectionProfile[]>([]);
  const [provider, setProvider] = useState('');
  const [providerSwitching, setProviderSwitching] = useState(true);
  const [providerError, setProviderError] = useState('');
  const activeProfile = connections.find(row => row.slot === provider);
  const providerId = activeProfile?.id ?? '';
  const backgroundId = settings?.backgroundModels?.[providerId] ?? '';
  const model = useChatModel({ activeProfile, session, owner, backgroundId, updatePreferences });
  const { setCatalog } = model;

  async function selectProvider(row: ConnectionProfile) {
    if (!row.id || row.unavailable) return;
    const next = row.slot;
    setProviderError('');
    setProviderSwitching(true);
    try {
      await window.amadeus.setBillingProvider(row.billing ? row.id : null);
      setCatalog(undefined);
      setProvider(next);
      try {
        localStorage.setItem('amadeus.activeProvider', next);
      } catch {
        setProviderError('Не удалось запомнить активное подключение.');
      }
    } catch {
      setProviderError('Не удалось переключить провайдера.');
    } finally {
      setProviderSwitching(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    void window.amadeus.connections().then(async rows => {
      if (cancelled) return;
      setConnections(rows);
      const saved = localStorage.getItem('amadeus.activeProvider');
      const row = restoreConnection(rows, saved);
      if (!row || row.unavailable) throw new Error();
      await selectProvider(row);
    }).catch(() => setProviderError('Не удалось восстановить подключение API.'))
      .finally(() => {
        if (cancelled) return;
        setProviderSwitching(false);
      });
    return () => { cancelled = true; };
  }, []);

  return {
    connections, setConnections, connectionBusy, setConnectionBusy, provider, setProvider, providerSwitching,
    providerError, setProviderError, selectProvider, activeProfile, providerId, backgroundId, model,
  };
}
