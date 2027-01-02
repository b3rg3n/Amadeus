import { useEffect, useState, type FormEvent } from 'react';

function DiscordStatus() {
  const [status, setStatus] = useState('');
  useEffect(() => {
    let disposed = false;
    async function refresh() {
      const text = await window.amadeus.discordStatus().catch(() => 'Статус Discord недоступен.');
      if (!disposed) setStatus(text);
    }
    void refresh();
    const timer = window.setInterval(refresh, 2000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, []);
  return <p role="status">{status}</p>;
}
import {
  DEFAULT_SETTINGS,
  HEX_ACCENT_PATTERN,
  MAX_SURFACE_OPACITY,
  MIN_SURFACE_OPACITY,
  type Settings,
} from '../../shared/settings';
import { getAccentForeground } from './appearance';

const palette = [
  { name: 'Красный', hex: DEFAULT_SETTINGS.accent },
  { name: 'Оранжевый', hex: '#F59E0B' },
  { name: 'Зелёный', hex: '#22C55E' },
  { name: 'Голубой', hex: '#38BDF8' },
  { name: 'Фиолетовый', hex: '#A78BFA' },
  { name: 'Серый', hex: '#D1D5DB' },
];

interface AppearanceSettingsProps {
  preview: Settings;
  saving: boolean;
  systemBackgroundAvailable: boolean;
  macVibrancyAvailable?: boolean;
  onPreview: (settings: Settings) => void;
  onSave: (settings: Settings) => Promise<void>;
  onClose: () => void;
}

export function AppearanceSettings({
  preview, saving, systemBackgroundAvailable, macVibrancyAvailable = false, onPreview, onSave, onClose,
}: AppearanceSettingsProps) {
  const [hex, setHex] = useState(preview.accent);
  const [saveError, setSaveError] = useState(false);
  const validHex = HEX_ACCENT_PATTERN.test(hex);

  function updateHex(value: string) {
    setHex(value);
    if (HEX_ACCENT_PATTERN.test(value)) {
      onPreview({ ...preview, accent: value.toUpperCase() });
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validHex || saving) return;

    setSaveError(false);
    try {
      await onSave(preview);
    } catch {
      setSaveError(true);
    }
  }

  return (
    <div className="appearance-settings">
      <form onSubmit={save}>
        <fieldset disabled={saving}>
          <legend className="visually-hidden">Стиль, цвет и прозрачность</legend>
          <section className="pref-group">
            <h3 id="interface-style-label">Стиль и цвет</h3>
            <p>Цвет и непрозрачность сразу видны в рабочей области.</p>
            <div className="interface-style-options" role="group" aria-labelledby="interface-style-label">
              {([
                { id: 'classic', label: 'Классический' },
                { id: 'liquid-glass', label: 'Liquid Glass' },
              ] as const).map(({ id, label }) => <button type="button" key={id} aria-pressed={preview.interfaceStyle === id}
                onClick={() => onPreview({ ...preview, interfaceStyle: id })}>
                <span className={`interface-style-sample ${id}`} aria-hidden="true" />
                {label}
              </button>)}
            </div>
            <h3 id="chat-width-label">Ширина чата на этом устройстве</h3>
            <div className="interface-style-options" role="group" aria-labelledby="chat-width-label">
              {([
                ['adaptive', 'Адаптивная · вся ширина'], ['wide', 'Широкая · 90%'],
                ['standard', 'Стандартная · 1240 px'], ['compact', 'Компактная · 900 px'],
              ] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={preview.chatWidth === id}
                onClick={() => onPreview({ ...preview, chatWidth: id })}>{label}</button>)}
            </div>
            <label htmlFor="appearance-accent">Акцентный цвет (HEX)</label>
            <input
              id="appearance-accent"
              type="text"
              value={hex}
              maxLength={7}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={!validHex}
              aria-describedby={validHex ? undefined : 'accent-error'}
              onChange={(event) => updateHex(event.currentTarget.value)}
            />
            {!validHex && <p id="accent-error">Введите # и шесть шестнадцатеричных цифр, например #E4002B.</p>}

            <div className="accent-palette" role="group" aria-label="Палитра акцентов">
              {palette.map(({ name, hex }) => {
                const selected = hex === preview.accent.toUpperCase();
                return (
                  <button
                    key={hex}
                    type="button"
                    style={{ backgroundColor: hex, color: getAccentForeground(hex) }}
                    aria-label={`${name}: ${hex}`}
                    aria-pressed={selected}
                    onClick={() => updateHex(hex)}
                  >
                    {selected && <span aria-hidden="true">✓</span>}
                  </button>
                );
              })}
            </div>

          </section>
          <section className="pref-group">
            <h3>Обои переписки</h3>
            {(['wallpaperDim', 'wallpaperBlur'] as const).map(key => {
              const dim = key === 'wallpaperDim';
              return <div key={key}>
                <div className="opacity-label">
                  <label htmlFor={key}>{dim ? 'Затемнение' : 'Размытие'}</label>
                  <output htmlFor={key}>{preview[key]}{dim ? '%' : ' px'}</output>
                </div>
                <input id={key} type="range" min={0} max={dim ? 100 : 30} value={preview[key]}
                  onChange={event => onPreview({ ...preview, [key]: event.currentTarget.valueAsNumber })} />
              </div>;
            })}
          </section>
          <section className="pref-group">
            <h3>Непрозрачность фона сообщений и поля ввода</h3>
            <p>Для текущей темы. Текст и вложения останутся непрозрачными.</p>
            {(['user', 'assistant', 'composer'] as const).map(role => {
              const theme = preview.interfaceStyle;
              const values = preview.messageOpacity[theme];
              const id = `message-opacity-${role}`;
              return <div key={role}>
                <div className="opacity-label">
                  <label htmlFor={id}>{role === 'user' ? 'Мои сообщения' : role === 'composer' ? 'Поле ввода' : 'Ответы Amadeus'}</label>
                  <output htmlFor={id}>{values[role]}%</output>
                </div>
                <input id={id} type="range" min={0} max={100} value={values[role]}
                  aria-valuetext={`${values[role]}%`} onChange={event => onPreview({ ...preview,
                    messageOpacity: { ...preview.messageOpacity, [theme]: { ...values, [role]: event.currentTarget.valueAsNumber } },
                  })} />
              </div>;
            })}
          </section>
          <section className="pref-group">
            <h3>Фон и прозрачность</h3>
            <div className="opacity-label">
              <label htmlFor="appearance-opacity">Непрозрачность фона</label>
              <output htmlFor="appearance-opacity">{preview.surfaceOpacity}%</output>
            </div>
            <input
              id="appearance-opacity"
              type="range"
              min={MIN_SURFACE_OPACITY}
              max={MAX_SURFACE_OPACITY}
              value={preview.surfaceOpacity}
              aria-valuetext={`${preview.surfaceOpacity}%`}
              onChange={(event) => onPreview({ ...preview, surfaceOpacity: event.currentTarget.valueAsNumber })}
            />

            {preview.interfaceStyle === 'liquid-glass' ? <p>
              {systemBackgroundAvailable
                ? 'Системный Acrylic размывает фон за окном, если в Windows включены эффекты прозрачности. Ползунок непрозрачности ниже регулирует плотность стекла.'
                : macVibrancyAvailable
                ? 'Системный фон macOS мягко просвечивает сквозь окно. Ползунок непрозрачности ниже регулирует плотность стекла.'
                : 'Системная прозрачность доступна в Windows 11 22H2+ (Acrylic) и macOS. На этой системе эффект стекла работает внутри окна.'}
            </p> : <>
              <label htmlFor="appearance-window-background">Фон окна</label>
              <select
                id="appearance-window-background"
                value={systemBackgroundAvailable ? preview.windowBackground : 'solid'}
                disabled={!systemBackgroundAvailable}
                aria-describedby="window-background-hint"
                onChange={(event) => onPreview({
                  ...preview,
                  windowBackground: event.currentTarget.value === 'system' ? 'system' : 'solid',
                })}
              >
                <option value="solid">Обычный</option>
                <option value="system">Системный (Mica)</option>
              </select>
              <p id="window-background-hint">
                {systemBackgroundAvailable
                  ? 'В Mica боковая панель открыта системному фону, а ползунок меняет непрозрачность рабочей области и элементов. Эффект Mica зависит от настроек Windows.'
                  : 'Фон Mica доступен начиная с Windows 11 22H2. Сейчас используется обычный фон.'}
              </p>
            </>}
          </section>
          <section className="pref-group">
            <h3>Discord</h3>
            <label>
              <input type="checkbox" checked={preview.discordRpcEnabled}
                onChange={event => onPreview({ ...preview, discordRpcEnabled: event.currentTarget.checked })} />
              {' '}Показывать активность в Discord
            </label>
            <p>Discord показывает статус, время активности и название выбранной папки проекта. Полный путь и сообщения не передаются.</p>

            {preview.discordRpcEnabled && <DiscordStatus />}
          </section>
          <div className="appearance-actions">
            <button type="button" onClick={() => {
              setHex(DEFAULT_SETTINGS.accent);
              const { accent, surfaceOpacity, windowBackground, interfaceStyle, discordRpcEnabled } = DEFAULT_SETTINGS;
              onPreview({ ...preview, chatWidth: DEFAULT_SETTINGS.chatWidth, accent, surfaceOpacity, windowBackground, interfaceStyle, discordRpcEnabled,
                wallpaperDim: DEFAULT_SETTINGS.wallpaperDim, wallpaperBlur: DEFAULT_SETTINGS.wallpaperBlur,
                messageOpacity: DEFAULT_SETTINGS.messageOpacity });
            }}>Сбросить</button>
            <button type="button" onClick={onClose}>Отмена</button>
            <button className="accent-button" type="submit" disabled={!validHex}>
              {saving ? 'Сохранение…' : 'Сохранить'}
            </button>
          </div>
        </fieldset>
        {saveError && <p role="alert">Не удалось сохранить настройки. Попробуйте ещё раз.</p>}
      </form>
    </div>
  );
}
