import type { WorkspaceStore } from './workspace-store';
import { confirmImportInputSchema, customSkillInputSchema, importUrlInputSchema, skillIdSchema, toggleSkillInputSchema } from '../shared/skills';
import type { SkillsStore } from './skills-store';
import { dialog, type BrowserWindow } from 'electron';
import {
  SKILLS_LIST_CHANNEL,
  SKILLS_READ_CHANNEL,
  SKILLS_INSTALL_CHANNEL,
  SKILLS_UNINSTALL_CHANNEL,
  SKILLS_TOGGLE_CHANNEL,
  SKILLS_SAVE_CUSTOM_CHANNEL,
  SKILLS_PREVIEW_IMPORT_FILE_CHANNEL,
  SKILLS_PREVIEW_IMPORT_URL_CHANNEL,
  SKILLS_CONFIRM_IMPORT_CHANNEL,
} from '../shared/amadeus';
import type { Handle, WithNativeDialog } from './trusted-ipc';

export function registerSkillsIpc(
  handle: Handle, workspace: WorkspaceStore,
  window: BrowserWindow, withNativeDialog: WithNativeDialog,
  skillsStore: SkillsStore, rulesEnabled: () => boolean,
) {
  handle(SKILLS_LIST_CHANNEL, () => {
    return skillsStore.list(workspace.selectedProjectPath, rulesEnabled());
  });
  handle(SKILLS_READ_CHANNEL, (input: unknown) => {
    return skillsStore.read(skillIdSchema.parse(input), workspace.selectedProjectPath);
  });
  handle(SKILLS_INSTALL_CHANNEL, (input: unknown) => {
    return skillsStore.installCatalog(skillIdSchema.parse(input), workspace.selectedProjectPath, rulesEnabled());
  });
  handle(SKILLS_UNINSTALL_CHANNEL, (input: unknown) => {
    return skillsStore.uninstall(skillIdSchema.parse(input), workspace.selectedProjectPath, rulesEnabled());
  });
  handle(SKILLS_TOGGLE_CHANNEL, (input: unknown) => {
    const { id, enabled } = toggleSkillInputSchema.parse(input);
    return skillsStore.setEnabled(id, enabled, workspace.selectedProjectPath, rulesEnabled());
  });
  handle(SKILLS_SAVE_CUSTOM_CHANNEL, (input: unknown) => {
    return skillsStore.saveCustom(customSkillInputSchema.parse(input), workspace.selectedProjectPath, rulesEnabled());
  });
  handle(SKILLS_PREVIEW_IMPORT_FILE_CHANNEL, async () => {
    const result = await withNativeDialog(() => dialog.showOpenDialog(window, {
      title: 'Импорт скилла (SKILL.md)',
      properties: ['openFile'],
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    }));
    if (result.canceled || !result.filePaths[0]) return undefined;
    return skillsStore.previewImportFile(result.filePaths[0]);
  });
  handle(SKILLS_PREVIEW_IMPORT_URL_CHANNEL, (input: unknown) => {
    return skillsStore.previewImportUrl(importUrlInputSchema.parse(input).url);
  });
  handle(SKILLS_CONFIRM_IMPORT_CHANNEL, (input: unknown) => {
    return skillsStore.confirmImport(confirmImportInputSchema.parse(input), workspace.selectedProjectPath, rulesEnabled());
  });
}
