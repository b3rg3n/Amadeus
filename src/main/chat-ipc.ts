import { localReader } from './local-attachment';
import { GO_CHAT } from './opencode-endpoint';
import { projectShell } from './system-command';
import { devEnvironment } from './dev-environment';
import { selectSearch } from './providers/search';
import { factAnalysisMessage, withFacts } from './fact-memory';
import {
  CHAT_EVENT_CHANNEL,
  START_CHAT_CHANNEL,
  STOP_CHAT_CHANNEL,
  DECIDE_EDIT_CHANNEL,
} from '../shared/amadeus';
import { runIdentitySchema } from '../shared/chat';
import { usesProjectTools } from '../shared/chat-mode';
import { editDecisionSchema } from '../shared/edit-preview';
import { generationKey, type Settings } from '../shared/settings';
import { startSessionChatSchema } from '../shared/workspace';
import { ChatRunner } from './chat-runner';
import { ProjectTools } from './project-tools';
import { generateTitle } from './session-title';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { allowsProjectTools } from '../shared/model-catalog';
import { dialog, shell } from 'electron';
import { suggestFact } from './smart-memory';
import type { createAccount } from './account';
import type { Lifecycle } from './app-lifecycle';
import type { MainWindow } from './main-window';
import type { Handle, WithNativeDialog } from './trusted-ipc';
import type { ProviderRuntime } from './provider-runtime';
import type { BillingSession } from './providers/billing';
import type { DiscordRpc } from './discord-rpc';
import type { WorkspaceStore } from './workspace-store';
import type { SkillsStore } from './skills-store';

interface ChatServices {
  lifecycle: Lifecycle;
  runtime: Pick<ProviderRuntime, 'providers' | 'searchEngines'>;
  readonly billing: BillingSession | undefined;
  settings(): Settings;
  workspace: WorkspaceStore;
  account: ReturnType<typeof createAccount>;
  discord: DiscordRpc;
  skillsStore: SkillsStore;
  environment: ReturnType<typeof devEnvironment>;
  withNativeDialog: WithNativeDialog;
  enqueueWrite<T>(task: () => Promise<T>): Promise<T>;
  publishTitle(id: string, title: string): void;
  notifyHistoryError(): void;
}

export function registerChatIpc(handle: Handle, main: MainWindow, services: ChatServices) {
  const { window, canSendEvent } = main;
  const { webContents } = window;
  const { lifecycle, runtime: { providers, searchEngines }, settings, workspace, account, discord,
    skillsStore, environment, withNativeDialog, enqueueWrite, publishTitle, notifyHistoryError } = services;
  let runBilling: BillingSession | undefined;
  let syncAfterSave: ReturnType<typeof account.beginRun> | undefined;
  const chat = new ChatRunner((event) => {
    const saved = workspace.recordEvent(event, syncAfterSave);
    if (event.type === 'text' || event.type === 'usage' || event.type === 'activity' || event.type === 'subagent' || event.type === 'editPreview' || event.type === 'editOutcome') {
      void saved.catch(notifyHistoryError);
      if (canSendEvent()) webContents.send(CHAT_EVENT_CHANNEL, event);
    } else {
      discord.track(event.runId, event.type);
      if (runBilling === services.billing) services.billing?.service.afterChat();
      runBilling = undefined;
      syncAfterSave = undefined;
      void saved.catch(notifyHistoryError).then(() => {
        if (canSendEvent()) webContents.send(CHAT_EVENT_CHANNEL, event);
      });
    }
  }, undefined, undefined, async (command, signal, cwd) => {
    const result = await withNativeDialog(() => dialog.showMessageBox(window, {
      type: 'question', title: 'Разрешение на запуск команды',
      message: cwd ? `Модель запрашивает запуск команды ${projectShell}` : `Модель запрашивает запуск ${command}.exe`,
      detail: cwd ? `Папка проекта: ${cwd}\n\nКоманда:\n${command}\n\nТекстовый результат команды будет передан модели.`
        : command === 'winver' ? 'Откроется системное окно сведений о версии Windows. Закройте его после просмотра.'
        : 'Текстовый результат команды будет передан модели.',
      buttons: ['Отклонить', 'Запустить'], defaultId: 0, cancelId: 0, noLink: true, signal,
    }));
    return !signal.aborted && result.response === 1;
  });
  let preparing = false;
  function interruptChat() {
    lifecycle.interruptBackground();
    chat.dispose();
    discord.interrupt();
    return workspace.interrupt();
  }
  handle(START_CHAT_CHANNEL, async (input: unknown) => {
    const request = startSessionChatSchema.safeParse(input);
    if (!request.success) throw new Error('Некорректный запрос чата');
    if (lifecycle.quitting || preparing || chat.running) throw new Error('Другой ответ уже генерируется');

    const generation = lifecycle.generation;
    preparing = true;
    try {
      const providerId = request.data.providerId ?? PLUSVIBE_PROFILE.id;
      const mode = request.data.mode ?? 'chat';
      if (mode === 'commands' && process.platform !== 'win32') throw new Error('Команды доступны в Windows.');
      const { modelId } = request.data;
      const { provider, connection, model, assertCurrent, backgroundModel } = await providers.prepare(providerId, modelId);
      const go = connection.baseURL === GO_CHAT;
      if (go && mode !== 'agent' && mode !== 'plan') throw new Error('OpenCode Go: выберите режим «Агент» или «План».');
      const local = Boolean(provider.local);
      const unsupported = model?.capabilities.tools === false;
      const plainChat = mode === 'chat' && (unsupported || (provider.generic === true && model?.capabilities.tools !== true));
      if ((!plainChat && unsupported)
        || (usesProjectTools(mode) && !allowsProjectTools(model, local))) {
        throw new Error('Поддержка инструментов для этой модели не подтверждена');
      }
      const assignments = settings().activeTeam?.assignments;
      const team: import('./agent/team').Team | undefined = mode === 'agent' && settings().subagentsEnabled
        && !request.data.computerUse && assignments && Object.keys(assignments).length ? {
          assignments,
          async resolve(id, selected) {
            if (id !== providerId) await providers.ensureCatalog(id);
            const child = await providers.prepare(id, selected);
            if (child.connection.key === undefined || !allowsProjectTools(child.model, !!child.provider.local)) {
              throw Error('Проверьте подключение и поддержку инструментов модели субагента.');
            }
            return {
              key: child.connection.key, baseURL: child.connection.baseURL, adapter: child.provider.generation,
              search: selectSearch(request.data.webSearch, child.model?.capabilities.tools, child.provider,
                { ...searchEngines, amadeus: account.search() }),
            };
          },
        } : undefined;
      const readLocal = await localReader(request.data.attachments ?? []);
      if (readLocal && (plainChat || mode === 'commands' || request.data.computerUse)) {
        throw Error('Для локального файла нужна модель с инструментами без Computer Use.');
      }
      let projectMemory: import('../shared/workspace').Project['memory'];
      let projectTools: ProjectTools | undefined;
      const sessionProject = await workspace.projectForSession(request.data.sessionId).catch(() => undefined);
      if (usesProjectTools(mode)) {
        if (!sessionProject?.path) {
          return false;
        }
        projectMemory = sessionProject.memory;
        projectTools = new ProjectTools(sessionProject.path, target => shell.trashItem(target), enqueueWrite);
      }
      assertCurrent();
      if (lifecycle.quitting || generation !== lifecycle.generation || !canSendEvent()) return false;
      const share = request.data.sharedHistory === true;
      if (share !== settings().sharedHistory) return false;
      const storedRequest = await workspace.beginChat(request.data, share, settings().fullHistory);
      try {
        assertCurrent();
      } catch (error) {
        await workspace.interrupt();
        throw error;
      }
      if (share === settings().sharedHistory && !lifecycle.quitting && generation === lifecycle.generation && canSendEvent()) {
        const charges = services.billing?.providerId === provider.id ? services.billing : undefined;
        runBilling = charges;
        const { signal } = lifecycle;
        const owner = account.projectOwner();
        function checkBackground() {
          signal.throwIfAborted();
          if (owner !== account.projectOwner()) throw Error('Account changed');
          assertCurrent();
        }
        function refreshCharges() {
          if (charges && services.billing === charges && !charges.signal.aborted) charges.service.afterChat();
        }
        const { sessionId, runId } = storedRequest;
        const selectedBackground = settings().backgroundModels?.[providerId];
        const limits = settings().limits;
        const message = factAnalysisMessage(go, mode, request.data.prompt);
        const memory = message === undefined ? undefined : account.startSuggestion();
        async function analyze(key: string | null) {
          if (message === undefined || !memory?.current()) return;
          const model = await backgroundModel(selectedBackground);
          if (!model || lifecycle.quitting || generation !== lifecycle.generation || !memory.current()) return;
          checkBackground();
          const item = await suggestFact(message, memory.context, model, key, connection.baseURL, limits.backgroundSeconds, signal).finally(refreshCharges);
          checkBackground();
          if (item && memory.current() && generation === lifecycle.generation && canSendEvent()) {
            webContents.send('amadeus:suggestion', { ...item, sessionId, owner: memory.owner });
          }
        }
        async function nameSession(key: string | null) {
          if (!settings().aiTitles) return;
          const prompt = await workspace.titlePrompt(sessionId, runId);
          if (!prompt || lifecycle.quitting || generation !== lifecycle.generation) return;
          // Naming is optional: retain the local preview if the provider refuses it.
          let title: string | undefined;
          try {
            const titleModel = await backgroundModel(selectedBackground);
            if (!settings().aiTitles || !titleModel || lifecycle.quitting || generation !== lifecycle.generation) return;
            checkBackground();
            title = await generateTitle(prompt, titleModel, key, connection.baseURL, undefined, limits.backgroundSeconds, signal).finally(refreshCharges);
            checkBackground();
          } catch {
            return;
          }
          if (title && !lifecycle.quitting && await workspace.applyGeneratedTitle(sessionId, runId, title)) {
            if (signal.aborted || owner !== account.projectOwner()) return;
            publishTitle(sessionId, title);
          }
        }
        syncAfterSave = account.beginRun(sessionId, runId);
        void syncAfterSave();
        discord.track(runId, 'start');
        try {
          const search = selectSearch(request.data.webSearch, model?.capabilities.tools, provider, { ...searchEngines, amadeus: account.search() });
          const skillsContext = await skillsStore.buildRuntimeContext({
            projectPath: sessionProject?.path ?? null,
            projectRulesEnabled: settings().projectRulesEnabled,
            prompt: request.data.prompt,
            pinnedSkillIds: request.data.pinnedSkills,
            plainChat,
          });
          const canSubagents = settings().subagentsEnabled && !plainChat && !request.data.computerUse
            && (mode === 'agent' || mode === 'plan' || mode === 'chat');
          const fastModel = canSubagents ? await backgroundModel(selectedBackground).catch(() => undefined) : undefined;
          const modelRequest = {
            computerUse: request.data.computerUse,
            ...withFacts(storedRequest, account.memory(), mode, projectMemory, account.factFilter()),
            options: settings().generation?.[generationKey(providerId, modelId)],
            accountPrompt: [account.prompt(mode),
              mode === 'agent' && projectTools && projectShell && !plainChat && !request.data.computerUse
                ? await environment(projectShell) : undefined,
            ].filter(Boolean).join('\n\n') || undefined,
            skillsPrompt: skillsContext.systemBlock || undefined,
          };
          chat.start({ ...modelRequest, readLocal }, { ...connection, rulesSource: skillsContext.rulesSource, subagents: canSubagents ? {
            enabled: true, team, fastModel,
            wholeResponse: (provider, model) => settings().generation?.[generationKey(provider ?? providerId, model)]?.wholeResponse,
          } : undefined, desktopHandle: request.data.computerUse ? window.getNativeWindowHandle().readUInt32LE() : undefined, limits, searchLimits: request.data.searchLimits, generation: provider.generation }, mode, projectTools, search, request.data.autoApproval,
            key => {
              if (go) return;
              void nameSession(key).catch(notifyHistoryError);
              void analyze(key).catch(() => {});
            }, plainChat, skillsContext.reader);
        } catch (error) {
          discord.track(runId, 'error');
          throw error;
        }
      } else {
        await workspace.interrupt();
        return false;
      }
      return true;
    } finally {
      preparing = false;
    }
  });
  handle(STOP_CHAT_CHANNEL, (input: unknown) => {
    const ids = runIdentitySchema.safeParse(input);
    if (!ids.success) throw new Error('Некорректный идентификатор запуска');
    chat.stop(ids.data);
  });
  handle(DECIDE_EDIT_CHANNEL, (input: unknown) => {
    chat.decideEdit(editDecisionSchema.parse(input));
  });

  return { busy: () => preparing || chat.running, interrupt: interruptChat };
}
