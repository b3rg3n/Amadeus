import type { WorkspaceStore } from './workspace-store';
import { changeProjectSchema, updatePreferencesSchema, renameSessionSchema, selectionSchema, sessionIdSchema } from '../shared/workspace';
import type { DiscordRpc } from './discord-rpc';
import { dialog, type BrowserWindow } from 'electron';
import {
  LOAD_WORKSPACE_CHANNEL,
  OPEN_PROJECT_CHANNEL,
  SELECT_WORKSPACE_CHANNEL,
  CREATE_SESSION_CHANNEL,
  RENAME_SESSION_CHANNEL,
  UPDATE_PREFERENCES_CHANNEL,
  DELETE_SESSION_CHANNEL,
} from '../shared/amadeus';
import type { Handle, WithNativeDialog } from './trusted-ipc';

export function registerWorkspaceIpc(
  handle: Handle, workspace: WorkspaceStore,
  window: BrowserWindow, withNativeDialog: WithNativeDialog,
  discord: DiscordRpc,
) {
  async function syncProject<T>(operation: Promise<T>) {
    const result = await operation;
    discord.setProject(workspace.selectedProjectPath);
    return result;
  }
  handle(LOAD_WORKSPACE_CHANNEL, () => {
    return syncProject(workspace.load());
  });
  handle('amadeus:changeProject', (input: unknown) => {
    return syncProject(workspace.changeProject(changeProjectSchema.parse(input)));
  });
  handle(OPEN_PROJECT_CHANNEL, async () => {
    const result = await withNativeDialog(() => dialog.showOpenDialog(window, { title: 'Открыть папку проекта', properties: ['openDirectory'] }));
    if (!result.canceled && result.filePaths[0]) return syncProject(workspace.openProject(result.filePaths[0]));
  });
  handle(SELECT_WORKSPACE_CHANNEL, (input: unknown) => {
    return syncProject(workspace.select(selectionSchema.parse(input)));
  });
  handle(CREATE_SESSION_CHANNEL, (input: unknown) => {
    return workspace.createSession(sessionIdSchema.parse(input));
  });
  handle(UPDATE_PREFERENCES_CHANNEL, (input: unknown) => {
    return workspace.updatePreferences(updatePreferencesSchema.parse(input));
  });
  handle('amadeus:chatBackup', async (action: unknown) => {
    try {
      const { backupDialog } = await import('./backup-dialog');
      return await withNativeDialog(() => backupDialog(window, workspace, action));
    } catch (error) {
      return { message: error instanceof RangeError ? 'Копия превышает 64 МиБ. Попробуйте без вложений.' :
        'Не удалось обработать копию. Проверьте доступ к файлу, формат и целостность данных.' };
    }
  });
  handle(RENAME_SESSION_CHANNEL, (input: unknown) => {
    const { sessionId, title } = renameSessionSchema.parse(input);
    return workspace.renameSession(sessionId, title);
  });
  handle(DELETE_SESSION_CHANNEL, (input: unknown) => {
    return syncProject(workspace.deleteSession(sessionIdSchema.parse(input)));
  });
}
