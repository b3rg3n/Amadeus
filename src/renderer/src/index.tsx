import { useEffect, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings';
import { getAccentForeground } from './appearance';
import { AppearanceSettings } from './appearance-settings';
import { demoCode } from './demo-session';
import { Dialog } from './dialog';
import { ModelPicker } from './model-picker';
import { PlusVibeSettings } from './plusvibe-settings';
import './styles.css';

function App() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [versionLabel, setVersionLabel] = useState('Загрузка версии…');
  const [settings, setSettings] = useState<Settings>();
  const [preview, setPreview] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsEditId, setSettingsEditId] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [systemBackgroundAvailable, setSystemBackgroundAvailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [connectionRevision, setConnectionRevision] = useState(0);

  useEffect(() => {
    void window.amadeus.getVersion().then(
      (version) => setVersionLabel(`Версия ${version}`),
      () => setVersionLabel('Версия недоступна'),
    );
  }, []);

  useEffect(() => {
    void window.amadeus.loadSettings().then(setSettings, () => setLoadFailed(true));
    void window.amadeus.supportsSystemBackground().then(setSystemBackgroundAvailable, () => {});
  }, []);

  function openSettings() {
    if (!settings) return;

    setPreview(settings);
    setSettingsEditId((id) => id + 1);
    setSettingsOpen(true);
  }

  function cancelSettings() {
    if (!saving) setSettingsOpen(false);
  }

  async function saveSettings(next: Settings) {
    setSaving(true);
    try {
      setSettings(await window.amadeus.saveSettings(next));
      setSettingsOpen(false);
    } finally {
      setSaving(false);
    }
  }

  const appearance = settingsOpen ? preview : settings ?? DEFAULT_SETTINGS;
  const appearanceStyle = {
    '--accent': appearance.accent,
    '--accent-foreground': getAccentForeground(appearance.accent),
    '--surface-opacity': `${appearance.surfaceOpacity}%`,
  } as CSSProperties;

  return (
    <div
      className={systemBackgroundAvailable ? 'app-shell app-shell-with-titlebar' : 'app-shell'}
      data-window-background={systemBackgroundAvailable && settings?.windowBackground === 'system' ? 'system' : 'solid'}
      style={appearanceStyle}
    >
      {systemBackgroundAvailable && <div className="window-titlebar" aria-hidden="true">Amadeus</div>}
      <aside className="sidebar" id="session-sidebar" aria-label="Проекты и сессии" inert={!sidebarOpen}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">A</span>
          <div>
            <strong>Amadeus</strong>
            <small>Рабочая область</small>
          </div>
        </div>
        <div className="sidebar-actions">
          <button type="button" disabled>Открыть папку</button>
          <button type="button" disabled><span aria-hidden="true">+</span> Новая сессия</button>
        </div>
        <div className="session-list">
          <h2>Сегодня</h2>
          <div className="session-active" aria-current="true">Исправить тест</div>
          <div className="session-other">Обзор проекта</div>
        </div>
        <footer className="sidebar-footer">
          <button type="button" aria-haspopup="dialog" aria-controls="plusvibe-dialog" onClick={() => setConnectionOpen(true)}>
            Подключение PlusVibeAPI
          </button>
          <button
            type="button"
            disabled={!settings}
            aria-haspopup="dialog"
            aria-controls="appearance-dialog"
            onClick={openSettings}
          >Настройки</button>
          {loadFailed && <small role="alert">Не удалось загрузить настройки.</small>}
          <small>{versionLabel}</small>
        </footer>
      </aside>

      <main className="workspace" aria-labelledby="session-title">
        <header className="workspace-header">
          <button
            className="sidebar-toggle"
            type="button"
            aria-controls="session-sidebar"
            aria-expanded={sidebarOpen}
            aria-label={sidebarOpen ? 'Свернуть боковую панель' : 'Развернуть боковую панель'}
            onClick={() => setSidebarOpen(!sidebarOpen)}
          >
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true">
              <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
              <path d="M8 4v12" />
            </svg>
          </button>
          <div className="session-heading">
            <span>Amadeus / Сессия</span>
            <h1 id="session-title">Исправить тест</h1>
          </div>
          <div className="billing">
            <span>Баланс <strong>1 250,00 ₽</strong></span>
            <button type="button" disabled>Расходы</button>
          </div>
        </header>

        <section className="message-feed" aria-label="Лента сообщений" tabIndex={0}>
          <div className="feed-content">
            <p className="demo-label"><span aria-hidden="true" />Демонстрационная сессия</p>

            <article className="message message-user">
              <h2>Вы</h2>
              <p>Проверь фильтрацию сессий и предложи тест, который не пропустит сессии из другого проекта.</p>
            </article>

            <article className="message message-assistant">
              <h2><span className="brand-mark message-mark" aria-hidden="true">A</span> Amadeus</h2>
              <p>Добавим тест с двумя проектами: результат должен содержать только сессию выбранного проекта.</p>

              <div className="code-block">
                <div className="code-label" id="demo-code-label">
                  <span>src/sessions.test.ts</span>
                  <span>TypeScript</span>
                </div>
                <pre tabIndex={0} aria-labelledby="demo-code-label"><code>{demoCode}</code></pre>
              </div>

              <details className="activity">
                <summary>Чтение src/sessions.ts</summary>
                <p>В демонстрации прочитан код фильтрации сессий по проекту.</p>
              </details>

              <div className="edit-card">
                <details>
                  <summary>Предложенные изменения <span className="added">+8</span> <span className="removed">−3</span></summary>
                  <p>Добавить сценарий для двух проектов в <code>src/sessions.test.ts</code>.</p>
                </details>
                <div className="edit-actions">
                  <button type="button" disabled>Отклонить</button>
                  <button type="button" className="accent-button" disabled>Применить</button>
                </div>
              </div>
            </article>
          </div>
        </section>

        <footer className="composer-dock">
          <div className="composer">
            <label className="visually-hidden" htmlFor="message">Сообщение</label>
            <textarea id="message" rows={2} placeholder="Напишите сообщение…" />
            <div className="composer-toolbar">
              <select aria-label="Режим">
                <option>План</option>
                <option>Чат</option>
                <option>Агент</option>
              </select>
              <ModelPicker key={connectionRevision} />
              <button type="button" className="accent-button send-button" disabled aria-label="Отправить сообщение">
                <span aria-hidden="true">↑</span>
              </button>
            </div>
          </div>
        </footer>
      </main>

      <Dialog id="appearance-dialog" labelledBy="appearance-title" open={settingsOpen} onCancel={cancelSettings}>
        <AppearanceSettings
          key={settingsEditId}
          preview={preview}
          saving={saving}
          systemBackgroundAvailable={systemBackgroundAvailable}
          onPreview={setPreview}
          onSave={saveSettings}
          onClose={cancelSettings}
        />
      </Dialog>
      <Dialog
        id="plusvibe-dialog"
        labelledBy="plusvibe-title"
        open={connectionOpen}
        onCancel={() => { if (!connectionBusy) setConnectionOpen(false); }}
      >
        {connectionOpen && <PlusVibeSettings
          onBusyChange={setConnectionBusy}
          onKeyChange={() => setConnectionRevision((revision) => revision + 1)}
        />}
        <button type="button" className="connection-close" disabled={connectionBusy} onClick={() => setConnectionOpen(false)}>
          Закрыть
        </button>
      </Dialog>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) {
  throw new Error('Не найден корневой элемент Amadeus');
}

createRoot(root).render(<App />);
