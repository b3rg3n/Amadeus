import type { SkillsSnapshot } from '../../shared/skills';
import { useEffect, useState } from 'react';
import type { SettingsState } from './use-settings';

export function useSkills(state: SettingsState, projectId?: string) {
  const { settings, setSettings, persistSettings, setPreview, setSaving } = state;
  const [skillsSnapshot, setSkillsSnapshot] = useState<SkillsSnapshot | null>(null);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState('');

  async function refreshSkills() {
    setSkillsLoading(true);
    setSkillsError('');
    try {
      setSkillsSnapshot(await window.amadeus.skillsList());
    } catch {
      setSkillsError('Не удалось загрузить список скиллов.');
    } finally {
      setSkillsLoading(false);
    }
  }

  useEffect(() => {
    void refreshSkills();
  }, [projectId, settings?.projectRulesEnabled]);

  async function toggleProjectRules(enabled: boolean) {
    if (!settings) return;
    setSaving(true);
    setSkillsError('');
    try {
      const saved = await persistSettings({ ...settings, projectRulesEnabled: enabled });
      setSettings(saved);
      setPreview((current) => ({ ...current, projectRulesEnabled: saved.projectRulesEnabled }));
    } catch {
      setSkillsError('Не удалось сохранить настройку правил проекта.');
    } finally {
      setSaving(false);
    }
  }

  return { skillsSnapshot, setSkillsSnapshot, skillsError, setSkillsError, skillsLoading, refreshSkills, toggleProjectRules };
}
