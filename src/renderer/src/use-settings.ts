import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings';
import { readSearchPreferences } from '../../shared/search-settings';
import { SettingsWriter } from './settings-writer';

export function useSettings() {
  const [settings, setSettings] = useState<Settings>();
  const [writer] = useState(() => new SettingsWriter());
  function persistSettings(next: Settings) {
    return writer.save(settings, next, value => window.amadeus.saveSettings(value));
  }
  const [preview, setPreview] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searchSettings, setSearchSettings] = useState(() => readSearchPreferences(localStorage));

  useEffect(() => {
    void window.amadeus.loadSettings().then(setSettings, () => setLoadFailed(true));
  }, []);
  async function saveSettings(next: Settings) {
    setSaving(true);
    try {
      setSettings(await persistSettings({ ...next, dictation: settings?.dictation ?? DEFAULT_SETTINGS.dictation }));
      setSettingsOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function saveDictationSettings() {
    if (!settings) return;
    setSaving(true);
    try {
      setSettings(await persistSettings({ ...settings, dictation: preview.dictation }));
    } finally {
      setSaving(false);
    }
  }

  return {
    settings, setSettings, persistSettings, preview, setPreview, saving, setSaving, loadFailed,
    settingsOpen, setSettingsOpen, searchSettings, setSearchSettings, saveSettings, saveDictationSettings,
  };
}

export type SettingsState = ReturnType<typeof useSettings>;
