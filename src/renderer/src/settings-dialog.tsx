import { TeamPicker } from './team-picker';
import { UpdateButton } from './update-button';
import { Diagnostics } from './diagnostics';
import { SearchSettings } from './search-settings';
import { ChatBackup } from './chat-backup';
import { AdvancedSettings } from './advanced-settings';
import { AppearanceSettings } from './appearance-settings';
import { DictationPanel } from './dictation-settings';
import { SkillsMarketplace } from './skills-marketplace';
import type { useWallpaper } from './wallpaper';
import type { useWorkspace } from './use-workspace';
import type { useDictation } from './use-dictation';
import { useState } from 'react';
import { DEFAULT_SETTINGS, HEX_ACCENT_PATTERN, updateGeneration, type Settings } from '../../shared/settings';
import { Dialog } from './dialog';
import { ApiSettings, type ApiSettingsProps } from './api-settings';
import type { useAppearance } from './use-appearance';
import type { useSkills } from './use-skills';

const settingsTabs = [
  { id: 'appearance', label: 'Внешний вид' },
  { id: 'api', label: 'API и модели' },
  { id: 'skills', label: 'Скиллы' },
  { id: 'dictation', label: 'Диктовка' },
  { id: 'search', label: 'Веб-поиск' },
  { id: 'advanced', label: 'Дополнительно' },
] as const;

function settingsTabIcon(id: (typeof settingsTabs)[number]['id']) {
  const props = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const };
  if (id === 'appearance') return <svg {...props}><circle cx="12" cy="12" r="9" /><path d="M12 3v18M12 7a5 5 0 0 1 0 10" /></svg>;
  if (id === 'api') return <svg {...props}><path d="M15 7a4 4 0 0 1 4 4c0 2.5-2 4-4 4H9l-4 4v-4a4 4 0 0 1 4-4" /><circle cx="11" cy="7" r="2" /><path d="m13 5 2-2m0 4 2-2" /></svg>;
  if (id === 'skills') return <svg {...props}><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z" /><path d="M19 16l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></svg>;
  if (id === 'dictation') return <svg {...props}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6" /></svg>;
  if (id === 'search') return <svg {...props}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
  return <svg {...props}><path d="M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M2 14h4m4-6h4m4 8h4" /></svg>;
}

interface SettingsDialogProps extends ApiSettingsProps {
  theme: ReturnType<typeof useAppearance>;
  skills: ReturnType<typeof useSkills>;
  wallpaper: ReturnType<typeof useWallpaper>;
  history: ReturnType<typeof useWorkspace>;
  dictation: ReturnType<typeof useDictation>;
  settingsBusy: boolean;
  versionLabel: string;
  navigation: ReturnType<typeof useSettingsNavigation>;
}

export function useSettingsNavigation(state: ApiSettingsProps['state'], refreshSkills: () => Promise<void>) {
  const { settings, setPreview, setSettingsOpen, saving, loadFailed } = state;
  const [settingsTab, setSettingsTab] = useState<(typeof settingsTabs)[number]['id']>('appearance');

  function openSkillsMarketplace() {
    setPreview(settings ?? DEFAULT_SETTINGS);
    setSettingsTab('skills');
    setSettingsOpen(true);
    void refreshSkills();
  }

  function openSettings() {
    if (saving) return;
    setPreview(settings ?? DEFAULT_SETTINGS);
    setSettingsTab(loadFailed ? 'api' : 'appearance');
    setSettingsOpen(true);
  }

  return { settingsTab, setSettingsTab, openSettings, openSkillsMarketplace };
}

export function SettingsDialog({
  state, api, owner, apiDisabled, theme, skills, wallpaper, history, dictation, settingsBusy, versionLabel, navigation,
}: SettingsDialogProps) {
  const { settingsTab, setSettingsTab } = navigation;
  const {
    settings, preview, setPreview, saving, settingsOpen, setSettingsOpen, searchSettings, setSearchSettings,
    saveSettings, saveDictationSettings,
  } = state;
  const { connections, activeProfile, providerId, model } = api;
  const { modelId, optionsKey } = model;
  const { systemBackgroundAvailable, macVibrancyAvailable, appearanceNotice, saveAppearance } = theme;
  const { skillsSnapshot, setSkillsSnapshot, skillsLoading, skillsError, toggleProjectRules, refreshSkills } = skills;

  function hasAppearanceChanges(saved: Settings, draft: Settings): boolean {
    return saved.accent !== draft.accent
      || saved.chatWidth !== draft.chatWidth
      || saved.interfaceStyle !== draft.interfaceStyle
      || saved.windowBackground !== draft.windowBackground
      || saved.surfaceOpacity !== draft.surfaceOpacity
      || saved.wallpaperDim !== draft.wallpaperDim
      || saved.wallpaperBlur !== draft.wallpaperBlur
      || saved.discordRpcEnabled !== draft.discordRpcEnabled
      || JSON.stringify(saved.messageOpacity) !== JSON.stringify(draft.messageOpacity);
  }

  function cancelSettings() {
    if (settingsBusy) return;
    if (dictation.owner === 'test' && dictation.phase !== 'idle') void dictation.cancel();
    setSettingsOpen(false);
  }

  function closeSettings() {
    if (settingsBusy) return;
    if (dictation.owner === 'test' && dictation.phase !== 'idle') void dictation.cancel();
    if (settings && hasAppearanceChanges(settings, preview) && HEX_ACCENT_PATTERN.test(preview.accent)) {
      void saveAppearance(preview);
      return;
    }
    setSettingsOpen(false);
  }

  function changeSettingsTab(tab: typeof settingsTab) {
    if (tab !== 'dictation' && dictation.owner === 'test' && dictation.phase !== 'idle') void dictation.cancel();
    setSettingsTab(tab);
  }

  return (
    <Dialog id="settings-dialog" className="settings-dialog" labelledBy="settings-title" open={settingsOpen} onCancel={closeSettings}>
      {settingsOpen && <div className="settings-shell">
        <aside className="settings-nav">
          <h2 id="settings-title">Настройки</h2>
          <div className="settings-tabs" role="tablist" aria-label="Разделы настроек" aria-orientation="vertical" onKeyDown={(event) => {
            const index = settingsTabs.findIndex(({ id }) => id === settingsTab);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? settingsTabs.length - 1
              : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? (index + settingsTabs.length - 1) % settingsTabs.length
              : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (index + 1) % settingsTabs.length : -1;
            if (next < 0 || settingsBusy) return;
            event.preventDefault();
            const id = settingsTabs[next].id;
            changeSettingsTab(id);
            event.currentTarget.querySelector<HTMLButtonElement>(`#settings-tab-${id}`)?.focus();
          }}>
            {settingsTabs.map(({ id, label }) => <button type="button" key={id} role="tab" id={`settings-tab-${id}`}
              aria-controls={`settings-panel-${id}`} aria-selected={settingsTab === id} tabIndex={settingsTab === id ? 0 : -1}
              disabled={settingsBusy} onClick={() => changeSettingsTab(id)}>
              {settingsTabIcon(id)}<span>{label}</span>
            </button>)}
          </div>
        </aside>
        <div className="settings-main">
          <header className="settings-header">
            <h3>{settingsTabs.find(t => t.id === settingsTab)?.label}</h3>
            <button type="button" aria-label="Закрыть настройки" disabled={settingsBusy} onClick={closeSettings}>×</button>
          </header>
          <div className="settings-content">
            <section id="settings-panel-appearance" role="tabpanel" aria-labelledby="settings-tab-appearance" hidden={settingsTab !== 'appearance'}>
              {wallpaper.controls}
              {appearanceNotice && <p role="alert">{appearanceNotice}</p>}
              {settings ? <AppearanceSettings preview={preview} saving={saving} systemBackgroundAvailable={systemBackgroundAvailable}
                macVibrancyAvailable={macVibrancyAvailable} onPreview={setPreview} onSave={saveAppearance} onClose={cancelSettings} />
                : <p role="alert">Не удалось загрузить настройки внешнего вида.</p>}
            </section>
            <section id="settings-panel-advanced" role="tabpanel" aria-labelledby="settings-tab-advanced" hidden={settingsTab !== 'advanced'}>
              <UpdateButton label={versionLabel} settings />
              <Diagnostics />
              <ChatBackup disabled={history.busy || !!history.runningId} reload={history.load} />
              {settings && <TeamPicker manage settings={settings} connections={connections} disabled={settingsBusy || !!history.runningId} save={saveSettings} />}
              {settings ? <AdvancedSettings aiTitles={settings.aiTitles} subagentsEnabled={settings.subagentsEnabled} full={settings.fullHistory} shared={settings.sharedHistory} value={settings.limits} busy={settingsBusy}
                target={providerId && modelId.trim() ? { key: optionsKey, name: `${activeProfile?.name ?? providerId} · ${modelId}`,
                  options: settings.generation?.[optionsKey], reasoning: model.selectedModel?.capabilities.reasoning } : undefined}
                save={(limits, sharedHistory, fullHistory, aiTitles, subagentsEnabled, options) => saveSettings({ ...settings, aiTitles, subagentsEnabled, limits, sharedHistory, fullHistory,
                  generation: options ? updateGeneration(settings.generation, optionsKey, options) : settings.generation })} /> : 'Настройки недоступны'}
            </section>
            <section id="settings-panel-search" role="tabpanel" aria-labelledby="settings-tab-search" hidden={settingsTab !== 'search'}>
              <SearchSettings rows={connections} value={searchSettings} change={setSearchSettings} disabled={apiDisabled} />
            </section>
            <section id="settings-panel-skills" role="tabpanel" aria-labelledby="settings-tab-skills" hidden={settingsTab !== 'skills'}>
              <SkillsMarketplace
                snapshot={skillsSnapshot}
                loading={skillsLoading}
                error={skillsError}
                projectRulesEnabled={settings?.projectRulesEnabled ?? true}
                onToggleProjectRules={toggleProjectRules}
                onSnapshot={setSkillsSnapshot}
                onRefresh={refreshSkills}
              />
            </section>
            <ApiSettings state={state} api={api} owner={owner} apiDisabled={apiDisabled} active={settingsTab === 'api'} />
            {settings ? <DictationPanel visible={settingsOpen && settingsTab === 'dictation'} value={preview.dictation} saved={settings.dictation}
              saving={saving} onChange={(dictation) => setPreview((current) => ({ ...current, dictation }))}
              onSave={saveDictationSettings} dictation={dictation} />
              : <section id="settings-panel-dictation" role="tabpanel" aria-labelledby="settings-tab-dictation" hidden={settingsTab !== 'dictation'}>
                <p role="alert">Не удалось загрузить настройки диктовки.</p>
              </section>}
          </div>
        </div>
      </div>}
    </Dialog>
  );
}
