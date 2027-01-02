import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { cloudAppearance, DEFAULT_SETTINGS, getWindowMaterial, type Settings } from '../../shared/settings';
import { getAccentForeground } from './appearance';
import type { SettingsState } from './use-settings';

export function useAppearance(state: SettingsState, owner?: string) {
  const { settings, setSettings, persistSettings, settingsOpen, setSettingsOpen, preview, setSaving } = state;
  const [systemBackgroundAvailable, setSystemBackgroundAvailable] = useState(false);
  const [macVibrancyAvailable, setMacVibrancyAvailable] = useState(false);
  useEffect(() => {
    void window.amadeus.supportsSystemBackground().then(setSystemBackgroundAvailable, () => {});
    void window.amadeus.supportsMacVibrancy?.().then(setMacVibrancyAvailable, () => {});
  }, []);

  const [appearanceNotice, setAppearanceNotice] = useState('');
  const appearanceRequest = useRef(0);
  const loadedOwner = useRef<string | undefined>(undefined);
  useEffect(() => {
    loadedOwner.current = undefined;
    setAppearanceNotice('');
    return () => { appearanceRequest.current++; };
  }, [owner]);

  useEffect(() => {
    if (!owner || !settings || settingsOpen || loadedOwner.current === owner) return;
    const token = ++appearanceRequest.current;
    void (async () => {
      try {
        const result = await window.amadeus.account({ action: 'appearance', owner });
        if (appearanceRequest.current !== token) return;
        loadedOwner.current = owner;
        if (result.sync?.owner !== owner || result.appearance === undefined) throw Error();
        if (result.appearance && JSON.stringify(result.appearance) !== JSON.stringify(cloudAppearance.parse(settings))) {
          const saved = await persistSettings({ ...settings, ...result.appearance });
          setSettings(saved);
        }
      } catch {
        if (appearanceRequest.current === token) {
          loadedOwner.current = owner;
          setAppearanceNotice('Не удалось загрузить оформление из облака. Используются настройки устройства.');
        }
      }
    })();
    return () => { appearanceRequest.current++; };
  }, [owner, settings, settingsOpen]);

  async function saveAppearance(next: Settings) {
    const token = ++appearanceRequest.current;
    loadedOwner.current = owner;
    setSaving(true);
    try {
      const base = settings ?? DEFAULT_SETTINGS;
      const saved = await persistSettings({
        ...base,
        accent: next.accent,
        chatWidth: next.chatWidth,
        interfaceStyle: next.interfaceStyle,
        windowBackground: next.windowBackground,
        surfaceOpacity: next.surfaceOpacity,
        wallpaperDim: next.wallpaperDim,
        wallpaperBlur: next.wallpaperBlur,
        messageOpacity: next.messageOpacity,
        discordRpcEnabled: next.discordRpcEnabled,
      });
      setSettings(saved);
      if (owner && token === appearanceRequest.current) {
        const value = cloudAppearance.parse(saved);
        const result = await window.amadeus.account({ action: 'appearance', owner, value }).catch(() => undefined);
        if (token !== appearanceRequest.current) return;
        if (result?.sync?.owner !== owner || !result.appearance) {
          setAppearanceNotice('Сохранено только на устройстве. Для повторной отправки нажми «Сохранить» ещё раз.');
          return;
        }
      }
      setAppearanceNotice('');
      setSettingsOpen(false);
    } finally { setSaving(false); }
  }

  const appearance = settingsOpen ? preview : settings ?? DEFAULT_SETTINGS;
  const windowMaterial = getWindowMaterial(appearance, systemBackgroundAvailable);
  const macGlassActive = macVibrancyAvailable && appearance.interfaceStyle === 'liquid-glass';
  const effectiveMaterial = macGlassActive ? 'vibrancy' : windowMaterial;
  useEffect(() => {
    if (!settings) return;
    void window.amadeus.previewWindowBackground?.({
      interfaceStyle: appearance.interfaceStyle,
      windowBackground: appearance.windowBackground,
    }).catch(() => {});
  }, [settings, appearance.interfaceStyle, appearance.windowBackground, systemBackgroundAvailable, macVibrancyAvailable]);
  const appearanceStyle = {
    '--content-width': { compact: '900px', standard: '1240px', wide: '90cqi', adaptive: '100%' }[appearance.chatWidth],
    '--accent': appearance.accent,
    '--accent-foreground': getAccentForeground(appearance.accent),
    '--surface-opacity': `${appearance.surfaceOpacity}%`,
    '--wallpaper-shade': `rgb(8 9 16 / ${appearance.wallpaperDim}%)`,
    '--wallpaper-blur': `${appearance.wallpaperBlur}px`,
    '--composer-alpha': appearance.messageOpacity[appearance.interfaceStyle].composer / 100,
    '--composer-opacity': `${appearance.messageOpacity[appearance.interfaceStyle].composer}%`,
    '--user-opacity': `${appearance.messageOpacity[appearance.interfaceStyle].user}%`,
    '--assistant-opacity': `${appearance.messageOpacity[appearance.interfaceStyle].assistant}%`,
  } as CSSProperties;

  return {
    appearance, appearanceNotice, appearanceStyle, effectiveMaterial, saveAppearance,
    systemBackgroundAvailable, macVibrancyAvailable,
  };
}
