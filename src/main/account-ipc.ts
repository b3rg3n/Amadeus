import { GO_CHAT } from './opencode-endpoint';
import { app, dialog } from 'electron';
import type { Settings } from '../shared/settings';
import type { Lifecycle } from './app-lifecycle';
import type { MainWindow } from './main-window';
import type { Handle, WithNativeDialog } from './trusted-ipc';
import type { ProviderRuntime } from './provider-runtime';
import type { registerProviderIpc } from './provider-ipc';
import type { WorkspaceStore } from './workspace-store';
import { type KeyEncryption } from './provider-key-store';
import { ProjectProgress } from './project-progress';
import { summaryRequest, summaryPreview } from '../shared/project-summary';
import { summarizeProject, analyzeHistory } from './smart-memory';
import { historyRequest, historyPreview } from '../shared/account';
import { HistoryProgress } from './history-progress';
import { createAccount } from './account';

interface AccountOptions {
  runtime: ProviderRuntime;
  workspace: WorkspaceStore;
  lifecycle: Lifecycle;
  encryption: KeyEncryption;
  providerIpc: Pick<ReturnType<typeof registerProviderIpc>, 'keyChanged'>;
  withNativeDialog: WithNativeDialog;
  settings: () => Settings;
}

export function registerAccountIpc(handle: Handle, main: MainWindow, options: AccountOptions) {
  const { workspace, lifecycle, encryption, providerIpc, withNativeDialog, settings } = options;
  const { window, canSendEvent } = main;
  const { webContents } = window;
  const { keyTarget, providers, openai } = options.runtime;
  const account = createAccount(undefined, workspace, async (service, email, origin, replace) => {
    const target = await keyTarget(service);
    const result = await withNativeDialog(() => dialog.showMessageBox(window, {
      type: 'question', buttons: ['Отмена', replace ? 'Обновить копию' : 'Скопировать'], defaultId: 0, cancelId: 0,
      message: `Отправить сохранённый ключ ${target.label} на ${origin} для ${email}?`,
      detail: replace ? `Ключ в записи «${replace.name}» (${replace.id}) будет перезаписан без возможности отмены. Локальный ключ не изменится.`
        : 'Будет создана новая серверная запись. Локальный ключ останется на устройстве.',
    }));
    if (result.response !== 1 || lifecycle.quitting) return;
    if (target.store) return target.store.loadKey();
    const connection = target.extra ? await target.extra.provider.connect() : await openai.find(target.id)!.store.credentials(target.id);
    return connection.key ?? undefined;
  }, async (service, email, key) => {
    const target = await keyTarget(service);
    const confirm = async (replace: boolean) => {
      const result = await withNativeDialog(() => dialog.showMessageBox(window, {
        type: 'question', defaultId: 0, cancelId: 0, buttons: ['Отмена', replace ? 'Заменить' : 'Восстановить'],
        message: `${replace ? 'Заменить существующий локальный ключ' : 'Установить ключ'} ${target.label} из аккаунта ${email}?`,
        detail: 'Ключ останется на устройстве и будет доступен в приложении даже после выхода или смены аккаунта.',
      }));
      return result.response === 1 && !lifecycle.quitting;
    };
    const { id, store, extra, custom } = target;
    if (custom) {
      await openai.find(id)!.store.save({ name: custom.name, baseURL: custom.baseURL, apiType: 'openai', useKey: true, key }, { confirm }, id);
    } else if (extra) {
      if (!await extra.restore(key, confirm)) return false;
    } else if (await store.save(key, { confirm }) !== 'encrypted') return false;
    providers.invalidate(id);
    providerIpc.keyChanged(id);
    return true;
  }, update => {
    if (canSendEvent()) webContents.send('amadeus:chat-transfer', update);
  });
  const projectProgress = new ProjectProgress(app.getPath('userData'), encryption);
  const historyProgress = new HistoryProgress(app.getPath('userData'), encryption);
  handle('amadeus:account', (input: unknown) => {
    const summary = summaryRequest.or(summaryPreview).safeParse(input);
    if (summary.success) {
      const { providerId, modelId, target, projectId } = summary.data;
      const owner = account.projectOwner();
      const generation = lifecycle.generation;
      return providers.prepare(providerId, modelId).then(async run => {
        const model = await run.backgroundModel(settings().backgroundModels?.[providerId]);
        const { key, baseURL } = run.connection;
        if (baseURL === GO_CHAT) throw new Error('Для анализа памяти выберите другой сервис.');
        const check = () => {
          run.assertCurrent();
          if (model !== target || owner !== account.projectOwner() || lifecycle.quitting || generation !== lifecycle.generation)
            throw Error('Project context changed');
        };
        if (key === undefined) throw Error('Model unavailable');
        return projectProgress.run({ owner, projectId, providerId, target, baseURL }, summary.data, check,
          (text, notes) => summarizeProject(text, notes, target, key, baseURL, settings().limits.backgroundSeconds));
      });
    }
    const batch = historyRequest.or(historyPreview).safeParse(input);
    if (!batch.success) return account(input);
    const request = batch.data;
    const { owner, providerId, modelId, target } = request;
    const memory = account.startSuggestion();
    const generation = lifecycle.generation;
    if (!memory || memory.owner !== owner) throw new Error('Память недоступна');
    return providers.prepare(providerId, modelId).then(async run => {
      const model = await run.backgroundModel(settings().backgroundModels?.[providerId]);
      const { key, baseURL } = run.connection;
      if (baseURL === GO_CHAT) throw new Error('Для анализа памяти выберите другой сервис.');
      run.assertCurrent();
      if (model !== target || key === undefined || !memory.current() || lifecycle.quitting || generation !== lifecycle.generation)
        throw new Error('Проверь модель и режим памяти');
      const scope = { owner, providerId, target, baseURL };
      const check = () => {
        run.assertCurrent();
        if (!memory.current() || lifecycle.quitting || generation !== lifecycle.generation) throw Error('Память изменилась');
      };
      if (request.action === 'history-preview')
        return historyProgress.run(scope, memory.context, request.batches, check, undefined, request.reset);
      return historyProgress.run(scope, memory.context, [request.messages], check, () =>
        analyzeHistory(request.messages, '', model, key, baseURL, settings().limits.backgroundSeconds), false, request.historyScope);
    });
  });
  return account;
}
