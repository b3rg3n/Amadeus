import { CloudProviders } from './cloud-providers';
import { uploadModels } from './model-sync';
import { ConnectionList, ConnectionSettings } from './connection-settings';
import { applyModelPreferences, readFavorites } from './model-default';
import type { ConnectionProfile } from '../../shared/connections';
import type { SettingsState } from './use-settings';
import type { useProvider } from './use-provider';

export interface ApiSettingsProps {
  state: SettingsState;
  api: ReturnType<typeof useProvider>;
  apiDisabled: boolean;
  owner?: string;
}
export function ApiSettings({ state, api, apiDisabled, owner, active }: ApiSettingsProps & { active: boolean }) {
  const { settings, setSettings, setSaving, setPreview, persistSettings } = state;
  const {
    connections, setConnections, setConnectionBusy, provider, setProvider, providerSwitching,
    providerError, setProviderError, selectProvider, activeProfile, providerId, backgroundId, model,
  } = api;
  const { modelCatalog, setCatalog, setModelRefresh, catalog, refreshDefault } = model;

  async function selectBackgroundModel(id: string) {
    if (!settings || !providerId || apiDisabled) return;
    const backgroundModels = { ...settings.backgroundModels };
    if (id) backgroundModels[providerId] = id;
    else delete backgroundModels[providerId];
    setSaving(true);
    setProviderError('');
    try {
      const saved = await persistSettings({ ...settings, backgroundModels });
      setSettings(saved);
      const stars = readFavorites(providerId);
      void uploadModels(owner, providerId, { favorites: stars, backgroundModel: backgroundId || null },
        { favorites: stars, backgroundModel: saved.backgroundModels?.[providerId] ?? null });
      setPreview(current => ({ ...current, backgroundModels: saved.backgroundModels }));
    } catch {
      setProviderError('Не удалось сохранить вспомогательную модель.');
    } finally {
      setSaving(false);
    }
  }

  const renderLocal = (row: ConnectionProfile) => <ConnectionSettings key={`${row.slot}:${row.id}:${row.name}:${row.baseURL}`}
    row={row} disabled={apiDisabled} setBusy={setConnectionBusy} onSaved={async (next, removed) => {
      if (next.fields === 'openai') {
        setConnections(await window.amadeus.connections());
        if (!next.id && provider === next.slot) {
          setCatalog(undefined);
          setProvider('');
          localStorage.removeItem('amadeus.activeProvider');
          return;
        }
      } else setConnections(rows => rows.map(item => item.slot === next.slot ? next : item));
      if (provider === next.slot) {
        setCatalog(undefined);
        setModelRefresh(value => value + 1);
      } else if (!removed && next.activateOnSave) await selectProvider(next);
    }} />;

  return (
    <section id="settings-panel-api" role="tabpanel" aria-labelledby="settings-tab-api" hidden={!active}>
      <div className="settings-api-card">
        <h3>Активное подключение</h3>
        <div className="settings-provider-controls">
          <select aria-label="Провайдер API" value={providerId} disabled={apiDisabled} onChange={(event) => {
            const id = event.currentTarget.value;
            const row = connections.find(item => item.id === id);
            if (row) void selectProvider(row);
          }}>
            {!activeProfile && <option value="" disabled>Выберите подключение</option>}
            {connections.map(row => row.id && <option key={row.slot} value={row.id} disabled={row.unavailable}>{row.name}</option>)}
          </select>
          <button type="button" disabled={!modelCatalog || apiDisabled} onClick={() => {
            setCatalog(undefined);
            setModelRefresh((revision) => revision + 1);
          }}>Обновить модели</button>
        </div>
        <p role="status">{providerSwitching ? 'Переключаем провайдера…' : !modelCatalog ? 'Загружаем модели…'
          : modelCatalog.ok ? `Моделей в списке: ${modelCatalog.models.length}`
          : modelCatalog.reason === 'no-key' ? 'Добавьте API-ключ для загрузки моделей.' : 'Не удалось загрузить список моделей.'}</p>
        {active && activeProfile && settings && <>
          <label className="pref-field">Модель для названий чатов
            <select value={backgroundId} disabled={apiDisabled || (!catalog.length && !backgroundId)}
              onChange={event => void selectBackgroundModel(event.currentTarget.value)}>
              <option value="">Использовать текущую модель</option>
              {backgroundId && !catalog.some(item => item.id === backgroundId) &&
                <option disabled value={backgroundId}>{backgroundId} — нет в списке</option>}
              {catalog.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
            </select>
          </label>
          <p>Названия новых сессий создаются отдельным запросом в этом подключении. Если модель недоступна, останется название из первого сообщения.</p>
        </>}
        {providerError && <p role="alert">{providerError}</p>}
      </div>
      {active && <div className="settings-api-connections">
        {owner !== undefined ? <CloudProviders renderLocal={renderLocal} key={owner} owner={owner} rows={connections} disabled={apiDisabled || !settings}
          backgrounds={settings?.backgroundModels ?? {}}
          onApply={async (id, stars, background) => {
            if (!settings || apiDisabled) throw new Error();
            const backgroundModels = { ...settings.backgroundModels };
            if (background) backgroundModels[id] = background;
            else delete backgroundModels[id];
            setSaving(true);
            try {
              await applyModelPreferences(id, stars, async () => {
                const saved = await persistSettings({ ...settings, backgroundModels });
                setSettings(saved);
                setPreview(current => ({ ...current, backgroundModels: saved.backgroundModels }));
              });
            } finally { refreshDefault(n => n + 1); setSaving(false); }
          }}
          onRestored={async slot => {
            setConnections(await window.amadeus.connections());
            if (provider === slot) { setCatalog(undefined); setModelRefresh(value => value + 1); }
          }} /> : <ConnectionList rows={connections} renderLocal={renderLocal} />}
      </div>}
    </section>
  );
}
