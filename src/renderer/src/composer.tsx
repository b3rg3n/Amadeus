import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Project, Session } from '../../shared/workspace';
import type { SearchPreferences } from '../../shared/search-settings';
import type { useWorkspace } from './use-workspace';
import type { useAttachments } from './use-attachments';
import { RecordingControls } from './recording-controls';
import type { useDictation } from './use-dictation';
import { useComposerSkills } from './use-composer-skills';
import { updateGeneration, type Settings } from '../../shared/settings';
import type { ConnectionProfile } from '../../shared/connections';
import type { useChatModel } from './use-chat-model';
import { MemoryCards } from './memory-card';
import { allowedSearch } from '../../shared/search-settings';
import { flushSync } from 'react-dom';
import { allowsProjectTools } from '../../shared/model-catalog';
import { autoApprovalSchema, supportsWebSearch, usesProjectTools } from '../../shared/chat-mode';
import { ComposerGeneration } from './composer-generation';
import { ModelPicker } from './model-picker';
import { ContextMeter } from './context-meter';
import { draftKey, useTextDrafts } from './text-drafts';
import { AttachmentList } from './attachment-list';
import { DictationStatistics } from './dictation-settings';
import { ComposerSkillsPopover, PinnedSkillChips, SkillSlashMenu } from './composer-skills';
import type { useSkills } from './use-skills';

interface ComposerProps {
  composerDockRef: RefObject<HTMLElement | null>;
  messageInput: RefObject<HTMLTextAreaElement | null>;
  history: ReturnType<typeof useWorkspace>;
  attachments: ReturnType<typeof useAttachments>;
  drafts: ReturnType<typeof useTextDrafts>;
  dictation: ReturnType<typeof useDictation>;
  draft: string;
  project?: Project;
  session?: Session;
  activeOwner?: string;
  smartOwner?: string;
  openMemory(id: string): void;
  mode: 'chat' | 'agent' | 'plan';
  connections: ConnectionProfile[];
  selectProvider(row: ConnectionProfile): Promise<void>;
  providerError: string;
  activeProfile?: ConnectionProfile;
  providerSwitching: boolean;
  model: ReturnType<typeof useChatModel>;
  skills: ReturnType<typeof useSkills>;
  openSkillsMarketplace(): void;
  searchSettings: SearchPreferences;
  settings?: Settings;
  apiDisabled: boolean;
  saveSettings(next: Settings): Promise<void>;
}

export function Composer({
  composerDockRef, messageInput, history, attachments, drafts, dictation, draft, project, session,
  activeOwner, smartOwner, openMemory, mode, connections, selectProvider, providerError, activeProfile, providerSwitching, model,
  skills: { skillsSnapshot, setSkillsSnapshot, setSkillsError, toggleProjectRules },
  openSkillsMarketplace, searchSettings, settings, apiDisabled, saveSettings
}: ComposerProps) {
  const { modelRefresh, modelId, selectedModel, favorites, changeFavorite, setCatalog, optionsKey } = model;
  const [generationError, setGenerationError] = useState(false);
  const recording = session && settings?.dictation.enabled && drafts.recording(session.id);
  const lastAgent = session?.turns.at(-1);
  const [dismissed, dismiss] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);
  const providerId = activeProfile?.id ?? '';
  const preferences = session?.preferences?.[providerId];
  const local = activeProfile?.fields === 'local';
  const webUnavailable = !session ? 'Откройте сессию.' : !modelId ? 'Выберите модель.'
    : selectedModel?.capabilities.tools === false ? 'Модель не поддерживает вызов инструментов.' : '';
  const projectModeUnavailable = !project?.path ? 'Для режимов «План» и «Агент» откройте папку проекта.'
    : webUnavailable || (!allowsProjectTools(selectedModel, local) ? 'Провайдер не подтвердил поддержку вызова инструментов для этой модели.' : '');
  const modeDisabled = !providerId || !session || Boolean(history.runningId) || history.busy || providerSwitching;
  function switchMode(next: 'chat' | 'agent' | 'plan') {
    if (!session || modeDisabled || mode === next) return;
    history.updatePreferences(session.id, providerId, { mode: next });
  }
  const autoApproval = mode === 'agent' ? preferences?.autoApproval ?? 'ask' : 'ask';
  const modeError = usesProjectTools(mode) ? projectModeUnavailable : '';
  const modeNotice = mode === 'chat' ? webUnavailable : modeError || (
    local && selectedModel?.capabilities.trainedForTools === false
      ? 'Модель не обучалась вызову инструментов. В LM Studio они могут работать нестабильно.' : '');
  const canSend = Boolean(!apiDisabled && session && modelId.trim() && (draft.trim() || attachments.files.length) && !attachments.loading && dictation.phase === 'idle'
    && !history.busy && !modeError
    && activeProfile && (activeProfile.storage === 'encrypted' || activeProfile.storage === 'memory'
      || (activeProfile.fields !== 'key' && activeProfile.storage === 'none')));

  function setDraft(value: string) {
    if (session) drafts.edit(session.id, () => value);
  }

  const { effectivePinnedSkills, slashMatches, slashIndex, setSlashIndex, setSlashDismissed, selectSlashSkill, togglePinSkill } =
    useComposerSkills(session, skillsSnapshot, draft, setDraft, messageInput);

  const [computerUse, setComputerUse] = useState<'off'|'once'|'session'>('off');
  useEffect(() => setComputerUse('off'), [session?.id, mode, providerId, modelId, activeProfile?.baseURL, activeOwner]);
  useEffect(() => window.amadeus.onChatEvent(event => {
    if (event.type === 'cancelled' || event.type === 'error') setComputerUse('off');
  }), []);
  function chooseComputerUse(value:string) {
    if (value === 'off') return setComputerUse('off');
    if (value !== 'once' && value !== 'session') return;
    if (window.confirm(`Включить Computer Use ${value === 'once' ? 'на следующий запрос' : 'на все запросы до выхода из этого чата'}?\n\n${activeProfile?.name} · ${modelId}\n${activeProfile?.baseURL || ''}\nВо время задачи модель получает кадры всего основного экрана, включая личные данные, и может нажимать кнопки без подтверждения. Ошибочные клики могут изменить или удалить данные. Закройте конфиденциальные окна.\n\nЖёлтая рамка означает трансляцию. Ctrl+Alt+Shift+F12 остановит задачу и отключит доступ.`)) setComputerUse(value);
  }

  function sendMessage() {
    if (canSend && session) {
      const files = attachments.files;
      void history.send(session.id, providerId, modelId.trim(), draft, mode, files.length ? files : undefined, supportsWebSearch(mode) ? allowedSearch(searchSettings, activeProfile) : undefined, autoApproval, settings?.sharedHistory,
        searchSettings.engine === 'off' ? undefined : searchSettings.limits[searchSettings.engine], computerUse !== 'off' && mode === 'agent', effectivePinnedSkills).then((sent) => {
        if (!sent) return;
        if (computerUse === 'once') setComputerUse('off');
        drafts.sent(session.id, draft);
        attachments.remove(files);
      });
    }
  }

  return (
    <footer ref={composerDockRef} className="composer-dock">
      {computerUse !== 'off' && !history.runningId && <div className="composer-banner">
        Computer Use · {computerUse === 'once' ? 'следующий запрос' : 'весь сеанс'} · автоклики
        <button type="button" onClick={()=>setComputerUse('off')}>Отключить</button>
      </div>}
      {project?.path && project.memory?.enabled && !history.runningId && !history.busy && lastAgent?.mode === 'agent' && lastAgent.status === 'done' && dismissed !== lastAgent.runId && !localStorage.getItem(`summary-skip:${project.id}:${lastAgent.runId}`) && <div className="composer-banner">
        <span className="composer-banner-text">Обновить память проекта?</span>
        <div className="composer-banner-actions">
          <button type="button" onClick={() => openMemory(project.id)}>Обновить</button>
          <button type="button" aria-label="Скрыть предложение" onClick={() => { dismiss(lastAgent.runId); localStorage.setItem(`summary-skip:${project.id}:${lastAgent.runId}`, '1'); }}>×</button>
        </div>
      </div>}
      {smartOwner && <MemoryCards key={smartOwner} owner={smartOwner} sessionId={mode === 'chat' || mode === 'agent' ? session?.id : undefined} />}
      <form className="composer" onSubmit={(event) => { event.preventDefault(); sendMessage(); }}>
        {session && slashMatches.length > 0 && (
          <SkillSlashMenu
            items={slashMatches}
            activeIndex={Math.min(slashIndex, slashMatches.length - 1)}
            onHover={setSlashIndex}
            onSelect={(skill) => selectSlashSkill(skill.id)}
          />
        )}
        <div className="composer-body">
        {session && effectivePinnedSkills.length > 0 && (
          <PinnedSkillChips
            skills={skillsSnapshot?.skills ?? []}
            pinnedIds={effectivePinnedSkills}
            onUnpin={togglePinSkill}
          />
        )}
        <label className="visually-hidden" htmlFor="message">Сообщение</label>
        <textarea
          ref={messageInput}
          id="message"
          data-session-id={session?.id}
          rows={1}
          placeholder="Напишите сообщение… (или / для скилла)"
          value={draft}
          disabled={!session}
          onChange={(event) => {
            setSlashDismissed(false);
            setDraft(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (slashMatches.length > 0 && !event.nativeEvent.isComposing) {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setSlashIndex((i) => (i + 1) % slashMatches.length);
                return;
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
                return;
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                setSlashDismissed(true);
                return;
              }
              if ((event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) && !event.repeat) {
                event.preventDefault();
                const picked = slashMatches[Math.min(slashIndex, slashMatches.length - 1)];
                if (picked) selectSlashSkill(picked.id);
                return;
              }
            }
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!event.repeat) sendMessage();
          }}
        />
        {dictation.owner === 'composer' && dictation.phase === 'recording' && dictation.capture &&
          <RecordingControls capture={dictation.capture} cancel={dictation.cancel} />}
        {session && (recording || drafts.transcript(session.id)) && <details key={draftKey(session.id, activeOwner)} className="attachment-status">
          <summary>Последняя расшифровка</summary>
          {drafts.transcript(session.id) && <textarea aria-label="Последняя расшифровка" readOnly rows={3} value={drafts.transcript(session.id)}
            onFocus={event => event.currentTarget.select()} />}
          {recording && <>
            <button type="button" disabled={dictation.phase !== 'idle'}
              onClick={() => void dictation.retry(recording.audio, text => drafts.retry(session.id, recording.token, text))}>
              Распознать заново
            </button>
            {recording.expected !== draft && <span> Черновик изменён. Новый текст появится только здесь.</span>}
          </>}
        </details>}
        {!!attachments.files.length && <AttachmentList files={attachments.files} onRemove={(file) => attachments.remove([file])} />}
        {attachments.loading && <p role="status" className="attachment-status">Читаем вложения…</p>}
        {session && drafts.failed(session.id) && <p role="alert" className="attachment-status">Не удалось сохранить черновик на устройстве. Скопируй текст перед выходом.</p>}
        {attachments.error && <p role="alert" className="attachment-status">{attachments.error}</p>}
        {dictation.owner === 'composer' && dictation.error && <p role="alert" className="attachment-status">{dictation.error}</p>}
        {dictation.owner === 'composer' && dictation.error && dictation.stats && <DictationStatistics stats={dictation.stats} />}
        </div>
        {generationError && <p role="alert" className="attachment-status">Не удалось сохранить параметры генерации. Проверь значения и повтори выбор.</p>}
        <div className="composer-toolbar">
          <input ref={fileInput} type="file" multiple hidden onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (files.length) void attachments.add(files);
            messageInput.current?.focus();
          }} />
          <div className="mode-segmented" role="group" aria-label="Режим чата" aria-describedby={modeNotice ? 'chat-mode-description' : undefined}>
            <button type="button" aria-pressed={mode === 'chat'} disabled={modeDisabled} onClick={() => switchMode('chat')}>Чат</button>
            <button type="button" aria-pressed={mode === 'plan'} disabled={modeDisabled || Boolean(projectModeUnavailable)}
              title={projectModeUnavailable || undefined} onClick={() => switchMode('plan')}>План</button>
            {project?.path && <button type="button" aria-pressed={mode === 'agent'} disabled={modeDisabled || Boolean(projectModeUnavailable)}
              title={projectModeUnavailable || undefined} onClick={() => switchMode('agent')}>Агент</button>}
          </div>
          <div className="composer-controls">
          <ModelPicker
            connections={connections}
            selectProvider={selectProvider}
            providerError={providerError}
            switching={providerSwitching}
            revision={modelRefresh}
            profile={activeProfile}
            selectedId={modelId}
            favorites={favorites}
            onFavorite={changeFavorite}
            onSelect={(id) => {
              if (session) history.updatePreferences(session.id, providerId, { modelId: id });
            }}
            onCatalogChange={setCatalog}
            disabled={!session || apiDisabled}
          />
          <ComposerSkillsPopover
            snapshot={skillsSnapshot}
            pinnedIds={effectivePinnedSkills}
            projectRulesEnabled={settings?.projectRulesEnabled ?? true}
            disabled={Boolean(history.runningId)}
            onToggleSkill={async (id, enabled) => {
              try {
                setSkillsSnapshot(await window.amadeus.skillsToggle({ id, enabled }));
              } catch {
                setSkillsError('Не удалось переключить скилл.');
              }
            }}
            onTogglePin={togglePinSkill}
            onToggleProjectRules={toggleProjectRules}
            onOpenMarketplace={openSkillsMarketplace}
          />
          {((mode === 'agent') || (settings && providerId && modelId.trim())) && (() => {
            const activeGeneration = settings?.generation?.[optionsKey];
            const hasCustomTune = Boolean(computerUse !== 'off' || (mode === 'agent' && autoApproval !== 'ask')
              || activeGeneration?.temperature !== undefined
              || activeGeneration?.reasoning_effort);
            return <>
              <button
                type="button"
                className="composer-tune-trigger"
                popoverTarget="composer-tune-popover"
                aria-label="Параметры генерации"
                title="Параметры генерации и автоапрув"
                data-active={hasCustomTune || undefined}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M2 14h4m4-6h4m4 8h4" />
                </svg>
              </button>
              <div id="composer-tune-popover" className="composer-tune-popover" popover="auto" aria-label="Параметры генерации">
                <span className="tune-title">Параметры</span>
                {mode === 'agent' && navigator.userAgent.includes('Windows') && (
                  <label className="tune-row">
                    <span>Computer Use</span>
                    <select value={computerUse} disabled={Boolean(history.runningId)} onChange={e=>chooseComputerUse(e.currentTarget.value)}>
                      <option value="off">Выключено</option>
                      <option value="once">Один запрос</option>
                      <option value="session">Весь сеанс чата</option>
                    </select>
                    <small>Трансляция основного экрана и левый клик. Автоапрув всех экранных действий. Нужны зрение и инструменты.</small>
                  </label>
                )}
                {mode === 'agent' && computerUse === 'off' && (
                  <label className="tune-row">
                    <span>Автоапрув</span>
                    <select aria-label="Автоапрув" title="Автоапрув" value={autoApproval} disabled={!providerId || !session || Boolean(history.runningId) || providerSwitching}
                      onChange={(event) => {
                        const choice = autoApprovalSchema.safeParse(event.currentTarget.value);
                        if (session && choice.success) history.updatePreferences(session.id, providerId, { autoApproval: choice.data });
                      }}>
                      <option value="ask">Всегда спрашивать</option>
                      <option value="edits">Только правки</option>
                      <option value="commands">Только команды</option>
                      <option value="deletions">Только удаление</option>
                      <option value="all">Апрув всего</option>
                    </select>
                  </label>
                )}
                {settings && providerId && modelId.trim() && <ComposerGeneration
                  options={activeGeneration} reasoning={selectedModel?.capabilities.reasoning}
                  disabled={apiDisabled || !session} save={options => {
                    setGenerationError(false);
                    void saveSettings({ ...settings, generation: updateGeneration(settings.generation, optionsKey, options) })
                      .catch(() => setGenerationError(true));
                  }} />}
              </div>
            </>;
          })()}
          </div>
          <div className="composer-input-tools">
          {session && <ContextMeter fullHistory={settings?.fullHistory} sharedHistory={settings?.sharedHistory} turns={session.turns} modelId={modelId} providerId={providerId}
            limit={selectedModel?.contextWindow}
            draft={draft} files={attachments.files} />}
          <button type="button" className="attach-button" aria-label="Прикрепить файлы" title="Прикрепить файлы"
            disabled={!session || attachments.loading} onClick={() => fileInput.current?.click()}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="m20.8 11.6-8.7 8.7a5 5 0 0 1-7.1-7.1l9.4-9.4a3.4 3.4 0 0 1 4.8 4.8l-9.4 9.4a1.7 1.7 0 0 1-2.4-2.4l8.7-8.7" />
            </svg>
          </button>
          {dictation.available && (settings?.dictation.enabled || (dictation.owner === 'composer' && dictation.phase !== 'idle')) && <button type="button" className="attach-button dictation-button"
            aria-label={dictation.phase === 'recording' ? 'Остановить диктовку' : 'Диктовать сообщение'}
            title={dictation.phase === 'recording' ? 'Остановить диктовку' : 'Диктовать сообщение'}
            aria-pressed={dictation.phase === 'recording'}
            disabled={dictation.phase === 'starting' || dictation.phase === 'transcribing' || (dictation.owner === 'test' && dictation.phase !== 'idle') || (!session && dictation.phase !== 'recording')}
            onClick={() => {
              const token = Symbol();
              void dictation.toggle('composer', ({ text }) => {
                if (!session || !text) return;
                const input = messageInput.current;
                const editing = input && input === document.activeElement && input.dataset.sessionId === session.id;
                const selection = editing ? [input.selectionStart, input.selectionEnd, input.selectionDirection] as const : null;
                // Commit before the next input event can submit a stale textarea value.
                flushSync(() => drafts.appendSpeech(session.id, token, text));
                if (input && input === messageInput.current && input.dataset.sessionId === session.id && selection) {
                  input.setSelectionRange(...selection);
                } else if (input?.dataset.sessionId === session.id && document.activeElement?.matches('.dictation-button')) {
                  input.focus();
                  input.setSelectionRange(input.value.length, input.value.length);
                }
              }, undefined, audio => {
                if (session) drafts.capture(session.id, token, audio);
              }, () => {
                if (session) drafts.discard(session.id, token);
              });
            }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <rect x="9" y="3" width="6" height="12" rx="3" />
              <path d="M5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-3 0h6" />
            </svg>
          </button>}
          {history.runningId ? (
            <button type="button" className="accent-button stop-button" disabled={history.stopping} onClick={history.stop}>Стоп</button>
          ) : (
            <button type="submit" className="accent-button send-button" disabled={!canSend} aria-label="Отправить сообщение">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 19V5" />
                <path d="m6 11 6-6 6 6" />
              </svg>
            </button>
          )}
          </div>
        </div>
        <div className="composer-hints">
        {modeNotice && <p id="chat-mode-description" className="chat-mode-description" role="status">{modeNotice}</p>}
        {history.runningId && history.runningId !== session?.id && <p role="status">Ответ генерируется в другой сессии.</p>}
        </div>
      </form>
    </footer>
  );
}
