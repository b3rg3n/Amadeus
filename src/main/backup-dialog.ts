import { dialog, type BrowserWindow } from 'electron';
import { readFile, stat, writeFile } from 'node:fs/promises';
import type { WorkspaceStore } from './workspace-store';
import { decodeBackup, encodeBackup, maxBackupBytes } from './chat-backup';

const filters = [{ name: 'Amadeus JSON', extensions: ['json'] }];
export async function backupDialog(window: BrowserWindow, store: WorkspaceStore, action: unknown) {
  if (action === 'export') {
    const choice = await dialog.showMessageBox(window, { message: 'Сохранить локальные переписки всех видимых проектов?',
      detail: 'Файл не зашифрован. В сообщениях и файлах могут быть личные данные. Без облачных копий, пустых и активных чатов, журналов агента, настроек и памяти. При восстановлении все чаты попадут в «Локальный чат». Лимит — 64 МиБ.',
      checkboxLabel: 'Включить доступные на устройстве вложения', buttons: ['Продолжить', 'Отмена'], cancelId: 1 });
    if (choice.response !== 0) return;
    const { sessions, projects, skippedSessions } = await store.load();
    const visible = new Set(projects.map(p => p.id));
    const data = encodeBackup(sessions.filter(s => visible.has(s.projectId)), choice.checkboxChecked);
    if (!data) return { message: 'Нет завершённых локальных чатов для копирования.' };
    const save = await dialog.showSaveDialog(window, { filters, title: `Сохранить чатов: ${data.chats.length}`,
      defaultPath: `Amadeus-${Date.now()}.json` });
    if (save.canceled || !save.filePath) return;
    try { await writeFile(save.filePath, data.text, { flag: 'wx', mode: 0o600 }); }
    catch { return { message: 'Не удалось записать копию. Выберите новое имя файла и проверьте свободное место.' }; }
    return { message: `Сохранено чатов: ${data.chats.length}. Не прочитано с диска: ${skippedSessions}.` };
  }
  if (action !== 'restore') return;
  const open = await dialog.showOpenDialog(window, { title: 'Выберите копию переписок', filters, properties: ['openFile'] });
  if (open.canceled || !open.filePaths[0]) return;
  const path = open.filePaths[0];
  const info = await stat(path);
  if (!info.isFile() || info.size > maxBackupBytes) return { message: 'Выберите файл до 64 МиБ.' };
  const chats = decodeBackup(await readFile(path, 'utf8'));
  const names = chats.slice(0, 5).map(c => c.title.replace(/\s+/g, ' ')).join('\n');
  const files = chats.reduce((n, c) => n + c.turns.reduce((a, t) => a + (t.attachments?.length ?? 0), 0), 0);
  const confirmation = await dialog.showMessageBox(window, { message: `Чатов в копии: ${chats.length}. Вложений: ${files}.`,
    detail: `Добавить в «Локальный чат» без перезаписи? Копии видны всем аккаунтам на устройстве. Используйте только доверенные файлы.\n\n${names}${chats.length > 5 ? '\n…' : ''}`,
    buttons: ['Добавить', 'Отмена'], defaultId: 1, cancelId: 1 });
  if (confirmation.response !== 0) return;
  const { added, failed, skipped } = await store.restoreChats(chats);
  return { reload: added > 0, message: `Добавлено: ${added}. Повторов: ${skipped}. Ошибок записи: ${failed}.` };
}
