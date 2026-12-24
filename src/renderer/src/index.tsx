import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { DEFAULT_SETTINGS, getWindowMaterial, type Settings } from '../../shared/settings';
import { getAccentForeground } from './appearance';
import { AppearanceSettings } from './appearance-settings';
import { Billing } from './billing';
import { CompatibleSettings } from './compatible-settings';
import { allowsProjectTools, PLUSVIBE_PROFILE, type PlusVibeModelsResult } from '../../shared/plusvibe';
import { autoApprovalSchema, usesProjectTools } from '../../shared/chat-mode';
import { PolzaSettings } from './polza-settings';
import { POLZA_PROFILE, type CompatibleProfile } from '../../shared/compatible-provider';
import { Dialog, DialogLayer } from './dialog';
import { ModelPicker } from './model-picker';
import { ContextMeter } from './context-meter';
import { PlusVibeSettings } from './plusvibe-settings';
import { SessionDialog } from './session-dialog';
import { SessionFeed } from './session-feed';
import { useWorkspace } from './use-workspace';
import { useAttachments } from './use-attachments';
import { AttachmentList } from './attachment-list';
import { useDictation } from './use-dictation';
import { DictationPanel, DictationStatistics } from './dictation-settings';
import './styles.css';

const settingsTabs = [
  { id: 'appearance', label: 'Внешний вид' },
  { id: 'api', label: 'API и модели' },
  { id: 'dictation', label: 'Диктовка' },
] as const;

import { Divider, usePanels } from './editor/panels';
import { FileExplorer } from './editor/file-explorer';
import type { EditorDocument } from '../../shared/editor';
import { EditorPanel } from './editor/editor-panel';
import { CommitButton } from './editor/commit-button';

function App() {
  const [editorState, setEditorState] = useState<'initial' | 'hidden' | 'open'>('initial');
  const editorOpen = editorState === 'open';
  const [dialogLayer, setDialogLayer] = useState<HTMLDivElement | null>(null);
  const [nativeDialogOpen, setNativeDialogOpen] = useState(false);
  const panels = usePanels();
  const { layout: { sidebar: sidebarOpen, ai }, sidebar: setSidebarOpen, showMobileChat } = panels;
  useEffect(() => { if (!editorOpen) showMobileChat(false); }, [editorOpen]);
  const [compactSidebar, setCompactSidebar] = useState(false);
  const [compactLayout, setCompactLayout] = useState(() => window.matchMedia('(max-width: 759px)').matches);
  const visibleSidebar = compactLayout ? compactSidebar : sidebarOpen;
  const workspaceRef = useRef<HTMLElement>(null);
  const slide = useRef<Animation | null>(null);
  function toggleSidebar() {
    if (compactLayout) return setCompactSidebar(!compactSidebar);
    const pane = workspaceRef.current;
    if (!pane || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return setSidebarOpen(!sidebarOpen);
    }
    // FLIP: measure the current visual bounds even if a previous slide is in progress.
    const before = pane.getBoundingClientRect();
    slide.current?.cancel();
    flushSync(() => setSidebarOpen(!sidebarOpen));
    const after = pane.getBoundingClientRect();
    if (!after.width) return;
    slide.current = pane.animate([
      { transformOrigin: 'left center', transform: `translateX(${before.left - after.left}px) scaleX(${before.width / after.width})` },
      { transformOrigin: 'left center', transform: 'translateX(0) scaleX(1)' }
    ], { duration: 200, easing: 'cubic-bezier(.2,.75,.25,1)' });
  }
  useEffect(() => {
    const media = window.matchMedia('(max-width: 759px)');
    const update = () => { setCompactLayout(media.matches); setCompactSidebar(false); };
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);
  const [versionLabel, setVersionLabel] = useState('Загрузка версии…');
  const [settings, setSettings] = useState<Settings>();
  const [preview, setPreview] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<(typeof settingsTabs)[number]['id']>('appearance');
  const [loadFailed, setLoadFailed] = useState(false);
  const [systemBackgroundAvailable, setSystemBackgroundAvailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [connectionRevision, setConnectionRevision] = useState(0);
  const [compatible, setCompatible] = useState<CompatibleProfile>();
  const [compatibleLoading, setCompatibleLoading] = useState(true);
  const [compatibleBusy, setCompatibleBusy] = useState(false);
  const [compatibleRevision, setCompatibleRevision] = useState(0);
  const [polza, setPolza] = useState<CompatibleProfile>(POLZA_PROFILE);
  const [provider, setProvider] = useState<'plusvibe' | 'polza' | 'compatible'>('plusvibe');
  const [providerSwitching, setProviderSwitching] = useState(true);
  const [providerError, setProviderError] = useState('');
  const [modelCatalog, setCatalog] = useState<PlusVibeModelsResult>();
  const [modelRefresh, setModelRefresh] = useState(0);
  const [searchSessionId, setSearchSessionId] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sessionAction, setSessionAction] = useState<{ action: 'rename' | 'delete'; id: string }>();
  const history = useWorkspace();
  const data = history.workspace;
  const project = data?.projects.find((item) => item.id === data.selection.projectId);
  const byDate = (first: { updatedAt: string }, second: { updatedAt: string }) => second.updatedAt.localeCompare(first.updatedAt);
  const [documentPreview, setDocumentPreview] = useState<EditorDocument>();
  const [activeDocument, setActiveDocument] = useState<Pick<EditorDocument, 'path'>>();
  const documents = useRef<import('./editor/documents').Documents | null>(null);
  const switchingProject = useRef(false);
  async function changeProject(change: () => unknown) {
    if (switchingProject.current) return;
    switchingProject.current = true;
    const docs = documents.current;
    try {
      if (docs && !await docs.confirmClose()) {
        if (docs.error) { showMobileChat(false); setEditorState('open'); }
        return;
      }
      docs?.lockProject(true);
      await change();
    } finally {
      docs?.lockProject(false);
      switchingProject.current = false;
    }
  }
  useEffect(() => {
    let approved = false;
    function beforeClose(event: BeforeUnloadEvent) {
      const docs = documents.current;
      if (approved || !docs || (!docs.busy && !docs.tabs.some(t => t.dirty))) return;
      event.preventDefault();
      event.returnValue = false;
      if (!docs.busy) void docs.confirmClose().then(ok => {
        if (ok) { approved = true; window.close(); }
        else if (docs.error) { showMobileChat(false); setEditorState('open'); }
      });
    }
    window.addEventListener('beforeunload', beforeClose);
    return () => window.removeEventListener('beforeunload', beforeClose);
  }, []);
  useEffect(() => setDocumentPreview(undefined), [project?.id]);
  const projectSessions = (data?.sessions ?? []).filter((session) => session.projectId === project?.id).sort(byDate);
  const session = projectSessions.find((item) => item.id === data?.selection.sessionId);
  const attachments = useAttachments(session && project ? `${project.id}:${session.id}` : undefined);
  const currentAttach = useRef(attachFromCurrentSession);
  useLayoutEffect(() => { currentAttach.current = attachFromCurrentSession; });
  const attachSelection = useCallback((...args: Parameters<typeof attachFromCurrentSession>) => currentAttach.current(...args), []);
  function attachFromCurrentSession(file: import('../../shared/attachment').Attachment, sourceProject?: string) {
    if (switchingProject.current || !editorOpen || !session || !project || (sourceProject && sourceProject !== project.id)) {
      throw new Error('Откройте сессию текущего проекта.');
    }
    attachments.attachCode(file);
    if (!ai) panels.toggleAI();
    showMobileChat(true);
    setCompactSidebar(false);
    requestAnimationFrame(() => {
      if (messageInput.current?.dataset.sessionId === session.id) messageInput.current.focus();
    });
  }
  const dictation = useDictation();
  const fileInput = useRef<HTMLInputElement>(null);
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const activeProfile = provider === 'polza' ? polza : provider === 'compatible' ? compatible : undefined;
  const providerId = activeProfile?.id ?? PLUSVIBE_PROFILE.id;
  const preferences = session?.preferences?.[providerId];
  const rememberedModel = session ? preferences?.modelId ?? (session.providerId === providerId ? session.modelId : '') : '';
  const catalog = modelCatalog?.ok ? modelCatalog.modelIds : [];
  const local = activeProfile?.apiType === 'lm-studio';
  const modelId = (activeProfile && !local && !catalog.length) || catalog.includes(rememberedModel) ? rememberedModel : local && catalog.length === 1 ? catalog[0] : '';
  const toolCalling = modelCatalog?.ok ? modelCatalog.toolCalling : undefined;
  const webUnavailable = !session ? 'Откройте сессию.' : !modelId ? 'Выберите модель.'
    : toolCalling?.unsupported.includes(modelId) ? 'Модель не поддерживает вызов инструментов.' : '';
  const projectModeUnavailable = !project?.path ? 'Для режимов «План» и «Агент» откройте папку проекта.'
    : webUnavailable || (!allowsProjectTools(toolCalling, modelId, local) ? 'Провайдер не подтвердил поддержку вызова инструментов для этой модели.' : '');
  const lastTurn = session?.turns.at(-1);
  const savedMode = preferences?.mode ?? (lastTurn?.providerId === providerId ? lastTurn.mode : undefined) ?? 'chat';
  const mode = savedMode === 'web' || savedMode === 'commands' ? 'chat' : savedMode;
  const modeDisabled = !session || Boolean(history.runningId) || history.busy || providerSwitching;
  function switchMode(next: 'chat' | 'agent' | 'plan') {
    if (!session || modeDisabled || mode === next) return;
    setSearchSessionId(undefined);
    history.updatePreferences(session.id, providerId, { mode: next });
  }
  const autoApproval = mode === 'agent' ? preferences?.autoApproval ?? 'ask' : 'ask';
  const modeError = usesProjectTools(mode) ? projectModeUnavailable : '';
  const draft = session ? drafts[session.id] ?? '' : '';
  const modeNotice = mode === 'chat' ? webUnavailable : modeError || (
    local && toolCalling?.untrained?.includes(modelId)
      ? 'Модель не обучалась вызову инструментов. В LM Studio они могут работать нестабильно.' : '');
  const canEnableSearch = mode === 'chat' && !webUnavailable && providerId === PLUSVIBE_PROFILE.id;
  const searchEnabled = canEnableSearch && Boolean(session && searchSessionId === session.id);
  const canSend = Boolean(session && modelId.trim() && (draft.trim() || attachments.files.length) && !attachments.loading && dictation.phase === 'idle'
    && !history.runningId && !history.busy && !providerSwitching && !modeError
    && (!activeProfile?.useKey || activeProfile.hasKey));
  const settingsBusy = saving || connectionBusy || compatibleBusy || providerSwitching;
  const apiDisabled = settingsBusy || Boolean(history.runningId);

  async function selectProvider(next: typeof provider) {
    setSearchSessionId(undefined);
    setProviderError('');
    setProviderSwitching(true);
    try {
      await window.amadeus.setPlusVibeBillingActive(next);
      setCatalog(undefined);
      setProvider(next);
      try {
        localStorage.setItem('amadeus.activeProvider', next);
      } catch {
        setProviderError('Не удалось запомнить активное подключение.');
      }
    } catch {
      setProviderError('Не удалось переключить провайдера.');
    } finally {
      setProviderSwitching(false);
    }
  }

  function setDraft(value: string) {
    if (session) setDrafts((current) => ({ ...current, [session.id]: value }));
  }

  const targetSession = projectSessions.find(item => item.id === sessionAction?.id);

  function openSessionDialog(action: 'rename' | 'delete', id: string) {
    document.getElementById(`actions-${id}`)?.hidePopover();
    history.clearError();
    setSessionAction({ action, id });
  }

  function sendMessage() {
    if (canSend && session) {
      const files = attachments.files;
      void history.send(session.id, providerId, modelId.trim(), draft, mode, files.length ? files : undefined, searchEnabled, autoApproval).then((sent) => {
        if (!sent) return;
        if (searchEnabled) setSearchSessionId((current) => current === session.id ? undefined : current);
        setDrafts((current) => current[session.id] === draft ? { ...current, [session.id]: '' } : current);
        attachments.remove(files);
      });
    }
  }

  useEffect(() => {
    void window.amadeus.getVersion().then(
      (version) => setVersionLabel(`Версия ${version}`),
      () => setVersionLabel('Версия недоступна'),
    );
  }, []);

  useEffect(() => {
    void window.amadeus.loadSettings().then(setSettings, () => setLoadFailed(true));
    void window.amadeus.polzaProfile().then(setPolza, () => setProviderError('Не удалось загрузить настройки Polza.ai.'));
    let cancelled = false;
    void window.amadeus.loadCompatibleProfile().then(async (profile) => {
      if (cancelled) return;
      setCompatible(profile);
      const saved = localStorage.getItem('amadeus.activeProvider');
      if (saved === 'polza' || (saved === 'compatible' && profile)) await selectProvider(saved);
      else await window.amadeus.setPlusVibeBillingActive('plusvibe');
    }).catch(() => setProviderError('Не удалось восстановить подключение API.'))
      .finally(() => {
        if (cancelled) return;
        setCompatibleLoading(false);
        setProviderSwitching(false);
      });
    void window.amadeus.supportsSystemBackground().then(setSystemBackgroundAvailable, () => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => window.amadeus.onNativeDialog(setNativeDialogOpen), []);

  function openSettings() {
    setPreview(settings ?? DEFAULT_SETTINGS);
    setSettingsTab(loadFailed ? 'api' : 'appearance');
    setSettingsOpen(true);
  }

  function cancelSettings() {
    if (settingsBusy) return;
    if (dictation.owner === 'test' && dictation.phase !== 'idle') void dictation.cancel();
    setSettingsOpen(false);
  }

  function changeSettingsTab(tab: typeof settingsTab) {
    if (tab !== 'dictation' && dictation.owner === 'test' && dictation.phase !== 'idle') void dictation.cancel();
    setSettingsTab(tab);
  }

  async function saveSettings(next: Settings) {
    setSaving(true);
    try {
      setSettings(await window.amadeus.saveSettings({ ...next, dictation: settings?.dictation ?? DEFAULT_SETTINGS.dictation }));
      setSettingsOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function saveDictationSettings() {
    if (!settings) return;
    setSaving(true);
    try {
      setSettings(await window.amadeus.saveSettings({ ...settings, dictation: preview.dictation }));
    } finally {
      setSaving(false);
    }
  }

  const appearance = settingsOpen ? preview : settings ?? DEFAULT_SETTINGS;
  const windowMaterial = getWindowMaterial(settings ?? DEFAULT_SETTINGS, systemBackgroundAvailable);
  const appearanceStyle = {
    '--accent': appearance.accent,
    '--accent-foreground': getAccentForeground(appearance.accent),
    '--surface-opacity': `${appearance.surfaceOpacity}%`,
  } as CSSProperties;

  return (
    <div
      className="app-shell"
      data-window-background={windowMaterial === 'none' ? 'solid' : 'system'}
      data-window-material={windowMaterial}
      data-interface-style={appearance.interfaceStyle}
      data-native-dialog-open={nativeDialogOpen || undefined}
      style={appearanceStyle}
    >
      <DialogLayer.Provider value={dialogLayer}>
      <div ref={panels.root} style={panels.style} className={systemBackgroundAvailable ? 'app-content app-content-with-titlebar' : 'app-content'}>
      {systemBackgroundAvailable && <div className="window-titlebar" aria-hidden="true">Amadeus</div>}
      {visibleSidebar && !compactLayout && <Divider axis="side" panels={panels} />}
      <aside className="sidebar" id="session-sidebar" aria-label="Проекты и сессии" inert={!visibleSidebar}>
        <div className="brand">
          <div>
            <strong>Amadeus</strong>
            <small title={project?.path ?? undefined}>{project?.path ? project.name : 'Рабочая область'}</small>
          </div>
          {compactLayout && <button type="button" className="sidebar-close" aria-label="Свернуть боковую панель" onClick={() => setCompactSidebar(false)}>×</button>}
        </div>
        <div className="sidebar-actions">
          <div className="workspace-mode" role="group" aria-label="Режим работы">
            <button type="button" aria-pressed={!editorOpen && mode !== 'agent'} disabled={modeDisabled}
              onClick={() => { if (editorOpen) setEditorState('hidden'); if (mode === 'agent') switchMode('chat'); }}>Чат</button>
            <button type="button" aria-pressed={!editorOpen && mode === 'agent'} disabled={modeDisabled || Boolean(projectModeUnavailable)}
              title={projectModeUnavailable || undefined} onClick={() => { if (editorOpen) setEditorState('hidden'); switchMode('agent'); }}>Агент</button>
            <button type="button" className="editor-toggle" aria-pressed={editorOpen}
            onClick={() => setEditorState(editorOpen ? 'hidden' : 'open')}>Редактор</button>
          </div>
          <select aria-label="Проект" value={project?.id ?? ''} disabled={!data || history.busy} onChange={(event) => {
            const projectId = event.currentTarget.value;
            if (projectId === 'open-folder') {
              void changeProject(history.openProject);
              return;
            }
            const mostRecent = data?.sessions.filter((item) => item.projectId === projectId).sort(byDate)[0];
            void changeProject(() => history.select({ projectId, sessionId: mostRecent?.id ?? null }));
          }}>
            {!data && <option value="">Проекты</option>}
            {data?.projects.map((item) => <option key={item.id} value={item.id} title={item.path ?? undefined}>{item.name}</option>)}
            <option value="open-folder">+ Открыть папку…</option>
          </select>
          <button type="button" disabled={!data || history.busy} onClick={() => void history.createSession()}><span aria-hidden="true">+</span> Новая сессия</button>
        </div>
        <div className={editorOpen && project?.path ? 'side-stack split' : 'side-stack'}>
        {editorOpen && (project?.path ? <FileExplorer key={project.id} projectId={project.id} selected={activeDocument?.path}
          onOpen={doc => { showMobileChat(false); setDocumentPreview(doc); setCompactSidebar(false); }} /> :
          <button onClick={() => void changeProject(history.openProject)}>Открыть папку для просмотра…</button>)}
        {editorOpen && project?.path && <Divider axis="tree" panels={panels} />}
        <div className="session-list">
          <h2>Сессии</h2>
          {projectSessions.map((item) => (
            <div key={item.id} className="session-row">
              <button type="button" title={item.title}
                className={item.id === session?.id ? 'session-active' : 'session-other'}
                aria-current={item.id === session?.id} disabled={history.busy}
                onClick={() => void history.select({ projectId: item.projectId, sessionId: item.id })}
              >{item.title}{item.id === history.runningId && ' …'}</button>
              <button type="button" className="session-more" disabled={history.busy}
                aria-label={`Действия: ${item.title}`} popoverTarget={`actions-${item.id}`}>⋯</button>
              <div id={`actions-${item.id}`} popover="auto" className="session-actions">
                <button type="button" disabled={history.busy} onClick={() => openSessionDialog('rename', item.id)}>Переименовать</button>
                <button type="button" disabled={history.busy || item.id === history.runningId}
                  onClick={() => openSessionDialog('delete', item.id)}>Удалить</button>
              </div>
            </div>
          ))}
          {history.error && !sessionAction && <p role="alert">{history.error}</p>}
          {!data && history.error && <button type="button" disabled={history.busy} onClick={() => void history.load()}>Повторить загрузку</button>}
          {!!data?.skippedSessions && <p role="status">Не удалось открыть некоторые файлы сессий.</p>}
          {history.historyError && <p role="alert">Не удалось записать историю на диск.</p>}
        </div>
        </div>
        <footer className="sidebar-footer">
          <button
            type="button"
            disabled={!settings && !loadFailed}
            aria-haspopup="dialog"
            aria-controls="settings-dialog"
            onClick={openSettings}
          >Настройки</button>
          {loadFailed && <small role="alert">Не удалось загрузить настройки.</small>}
          <small>{versionLabel}</small>
        </footer>
      </aside>

      <main ref={workspaceRef} className="workspace" aria-labelledby="session-title" data-file-drag={draggingFiles || undefined}
      >
        <header className="workspace-header">
          <button
            className="sidebar-toggle"
            type="button"
            aria-controls="session-sidebar"
            aria-expanded={visibleSidebar}
            aria-label={visibleSidebar ? 'Свернуть боковую панель' : 'Развернуть боковую панель'}
            onClick={toggleSidebar}
          >
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true">
              <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
              <path d="M8 4v12" />
            </svg>
          </button>
          <div className="session-heading">
            <span title={project?.path ?? undefined}>{project?.name ?? 'Amadeus'} / Сессия</span>
            <h1 id="session-title" title={session?.title}>{session?.title ?? 'Нет открытой сессии'}</h1>
          </div>

          {editorOpen && <>
            {project?.path && <CommitButton key={project.id} projectId={project.id} />}
            <button className="ai-toggle" aria-expanded={ai} aria-controls="workspace-ai" onClick={panels.toggleAI}>
              {ai ? 'Скрыть ИИ' : history.pendingEdit ? 'ИИ · Подтвердить правку' : 'Показать ИИ'}
            </button>
            <button className="mobile-toggle" onClick={() => panels.showMobileChat(!panels.mobileChat)}>
              {panels.mobileChat ? 'К коду' : history.pendingEdit ? 'ИИ · Правка' : 'К чату'}
            </button>
          </>}
          {!compatibleLoading && provider !== 'compatible' && <Billing key={provider} polza={provider === 'polza'} connectionRevision={provider === 'polza' ? compatibleRevision : connectionRevision} />}
        </header>

        <div data-hide-ai={!ai || undefined} data-mobile-chat={panels.mobileChat || undefined} className={editorOpen ? 'workspace-body with-editor' : 'workspace-body'}>
          {editorState !== 'initial' && <EditorPanel onAttach={attachSelection} visible={editorOpen} projectId={project?.path ? project.id : undefined} controller={documents} doc={documentPreview} onDocument={setActiveDocument} />}
          {editorOpen && ai && <Divider axis="chat" panels={panels} />}
          <div id="workspace-ai" className="workspace-chat"
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files') || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
          event.preventDefault();
          const canAttach = Boolean(session && !attachments.loading);
          event.dataTransfer.dropEffect = canAttach ? 'copy' : 'none';
          setDraggingFiles(canAttach);
        }}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDraggingFiles(false);
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes('Files') || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
          event.preventDefault();
          setDraggingFiles(false);
          if (!session || attachments.loading) return;
          void attachments.add(Array.from(event.dataTransfer.files));
          messageInput.current?.focus();
        }}
        onPaste={(event) => {
          if (!session || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
          const files = Array.from(event.clipboardData.files);
          if (files.length) {
            event.preventDefault();
            void attachments.add(files);
            messageInput.current?.focus();
          } else if (!event.clipboardData.types.includes('text/plain') || event.clipboardData.types.includes('Files')) {
            void attachments.add();
          }
        }}
          >
            {editorOpen && <div className="workspace-mode editor-ai-mode" role="group" aria-label="Режим ИИ">
              {(['chat', 'plan', 'agent'] as const).map(next => <button key={next} type="button"
                aria-pressed={next === mode} disabled={modeDisabled || (next !== 'chat' && Boolean(projectModeUnavailable))}
                title={next !== 'chat' ? projectModeUnavailable || undefined : undefined} onClick={() => switchMode(next)}>
                {{ chat: 'Чат', plan: 'План', agent: 'Агент' }[next]}
              </button>)}
            </div>}
        <SessionFeed key={session?.id} session={session} stream={history.stream} ready={Boolean(data)} pendingEdit={history.pendingEdit} editOutcome={history.editOutcome} onEditDecision={history.decideEdit} />

        <footer className="composer-dock">
          <form className="composer" onSubmit={(event) => { event.preventDefault(); sendMessage(); }}>
            <div className="composer-body">
            <label className="visually-hidden" htmlFor="message">Сообщение</label>
            <textarea
              ref={messageInput}
              id="message"
              data-session-id={session?.id}
              rows={3}
              placeholder="Напишите сообщение…"
              value={draft}
              disabled={!session}
              onChange={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (!event.repeat) sendMessage();
              }}
            />
            {!!attachments.files.length && <AttachmentList files={attachments.files} onRemove={(file) => attachments.remove([file])} />}
            {attachments.loading && <p role="status" className="attachment-status">Читаем вложения…</p>}
            {attachments.error && <p role="alert" className="attachment-status">{attachments.error}</p>}
            {dictation.owner === 'composer' && dictation.error && <p role="alert" className="attachment-status">{dictation.error}</p>}
            {dictation.owner === 'composer' && dictation.error && dictation.stats && <DictationStatistics stats={dictation.stats} />}
            </div>
            <div className="composer-toolbar">
              <input ref={fileInput} type="file" multiple hidden onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
                if (files.length) void attachments.add(files);
                messageInput.current?.focus();
              }} />
              <div className="composer-input-tools">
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
                onClick={() => void dictation.toggle('composer', ({ text }) => {
                  if (!session || !text) return;
                  setDrafts((current) => {
                    const existing = current[session.id] ?? '';
                    return { ...current, [session.id]: existing && !/\s$/.test(existing) ? `${existing} ${text}` : existing + text };
                  });
                  if (messageInput.current?.dataset.sessionId === session.id) messageInput.current.focus();
                })}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                  <rect x="9" y="3" width="6" height="12" rx="3" />
                  <path d="M5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-3 0h6" />
                </svg>
              </button>}
              {session && <ContextMeter turns={session.turns} modelId={modelId} providerId={providerId}
                limit={modelCatalog?.ok && modelCatalog.contextLimits && Object.hasOwn(modelCatalog.contextLimits, modelId)
                  ? modelCatalog.contextLimits[modelId] : undefined}
                draft={draft} files={attachments.files} />}
              </div>
              {!editorOpen && mode !== 'agent' && <select className="composer-mode" aria-label="Режим чата" aria-describedby={modeNotice ? 'chat-mode-description' : undefined}
                value={mode} disabled={modeDisabled} onChange={(event) => switchMode(event.currentTarget.value === 'plan' ? 'plan' : 'chat')}>
                <option value="chat">Чат</option>
                <option value="plan" disabled={Boolean(projectModeUnavailable)} title={projectModeUnavailable || undefined}>План</option>
              </select>}
              {mode === 'agent' && <select aria-label="Автоапрув" title="Автоапрув" value={autoApproval} disabled={!session || Boolean(history.runningId) || providerSwitching}
                onChange={(event) => {
                  const choice = autoApprovalSchema.safeParse(event.currentTarget.value);
                  if (session && choice.success) history.updatePreferences(session.id, providerId, { autoApproval: choice.data });
                }}>
                <option value="ask">Всегда спрашивать</option>
                <option value="edits">Только правки</option>
                <option value="commands">Только команды</option>
                <option value="all">Команды и правки</option>
              </select>}
              <ModelPicker
                key={`${providerId}:${activeProfile ? compatibleRevision : connectionRevision}:${modelRefresh}`}
                profile={activeProfile}
                selectedId={modelId}
                onSelect={(id) => {
                  setSearchSessionId(undefined);
                  if (session) history.updatePreferences(session.id, providerId, { modelId: id });
                }}
                onCatalogChange={setCatalog}
                disabled={!session || Boolean(history.runningId) || providerSwitching}
              />
              {history.runningId ? (
                <button type="button" className="accent-button" disabled={history.stopping} onClick={history.stop}>Стоп</button>
              ) : (
                <button type="submit" className="accent-button send-button" disabled={!canSend} aria-label="Отправить сообщение">
                  <span aria-hidden="true">↑</span>
                </button>
              )}
            </div>
            <div className="composer-hints">
            {modeNotice && <p id="chat-mode-description" className="chat-mode-description" role="status">{modeNotice}</p>}
            {canEnableSearch && <label className="web-search-option">
              <input type="checkbox" checked={searchEnabled} disabled={Boolean(modeError || history.runningId || providerSwitching)}
                aria-describedby="web-search-description" onChange={(event) => setSearchSessionId(event.currentTarget.checked ? session?.id : undefined)} />
              <span>Веб-поиск для сообщения<small id="web-search-description">До одного платного запроса через PlusVibeAPI.</small></span>
            </label>}
            {history.runningId && history.runningId !== session?.id && <p role="status">Ответ генерируется в другой сессии.</p>}
            </div>
          </form>
        </footer>
          </div>
        </div>
      </main>
      </div>
      <div className="dialog-layer" ref={setDialogLayer} />

      <SessionDialog
        action={sessionAction?.action}
        session={targetSession}
        busy={history.busy}
        error={history.error}
        onClose={() => setSessionAction(undefined)}
        onConfirm={async (title) => {
          if (!targetSession) return false;
          if (sessionAction?.action === 'rename') return history.renameSession(targetSession.id, title);
          const deleted = await history.deleteSession(targetSession.id);
          if (deleted && targetSession.id === session?.id) attachments.clear();
          return deleted;
        }}
      />

      <Dialog id="settings-dialog" className="settings-dialog" labelledBy="settings-title" open={settingsOpen} onCancel={cancelSettings}>
        {settingsOpen && <>
          <header className="settings-header">
            <h2 id="settings-title">Настройки</h2>
            <button type="button" aria-label="Закрыть настройки" disabled={settingsBusy} onClick={cancelSettings}>×</button>
          </header>
          <div className="settings-tabs" role="tablist" aria-label="Разделы настроек" onKeyDown={(event) => {
            const index = settingsTabs.findIndex(({ id }) => id === settingsTab);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? settingsTabs.length - 1
              : event.key === 'ArrowLeft' ? (index + settingsTabs.length - 1) % settingsTabs.length
              : event.key === 'ArrowRight' ? (index + 1) % settingsTabs.length : -1;
            if (next < 0 || settingsBusy) return;
            event.preventDefault();
            const id = settingsTabs[next].id;
            changeSettingsTab(id);
            event.currentTarget.querySelector<HTMLButtonElement>(`#settings-tab-${id}`)?.focus();
          }}>
            {settingsTabs.map(({ id, label }) => <button type="button" key={id} role="tab" id={`settings-tab-${id}`}
              aria-controls={`settings-panel-${id}`} aria-selected={settingsTab === id} tabIndex={settingsTab === id ? 0 : -1}
              disabled={settingsBusy} onClick={() => changeSettingsTab(id)}>{label}</button>)}
          </div>
          <section id="settings-panel-appearance" role="tabpanel" aria-labelledby="settings-tab-appearance" hidden={settingsTab !== 'appearance'}>
            {settings ? <AppearanceSettings preview={preview} saving={saving} systemBackgroundAvailable={systemBackgroundAvailable}
              onPreview={setPreview} onSave={saveSettings} onClose={cancelSettings} />
              : <p role="alert">Не удалось загрузить настройки внешнего вида.</p>}
          </section>
          <section id="settings-panel-api" role="tabpanel" aria-labelledby="settings-tab-api" hidden={settingsTab !== 'api'}>
            <div className="settings-api-card">
              <h3>Активное подключение</h3>
              <div className="settings-provider-controls">
                <select aria-label="Провайдер API" value={providerId} disabled={apiDisabled} onChange={(event) => {
                  const id = event.currentTarget.value;
                  void selectProvider(id === polza.id ? 'polza' : id === compatible?.id ? 'compatible' : 'plusvibe');
                }}>
                  <option value={PLUSVIBE_PROFILE.id}>{PLUSVIBE_PROFILE.name}</option>
                  <option value={polza.id}>{polza.name}</option>
                  {compatible && <option value={compatible.id}>{compatible.name}</option>}
                </select>
                <button type="button" disabled={!modelCatalog || apiDisabled} onClick={() => {
                  setCatalog(undefined);
                  setModelRefresh((revision) => revision + 1);
                }}>Обновить модели</button>
              </div>
              <p role="status">{providerSwitching ? 'Переключаем провайдера…' : !modelCatalog ? 'Загружаем модели…'
                : modelCatalog.ok ? `Моделей в списке: ${modelCatalog.modelIds.length}`
                : modelCatalog.reason === 'no-key' ? 'Добавьте API-ключ для загрузки моделей.' : 'Не удалось загрузить список моделей.'}</p>
              {providerError && <p role="alert">{providerError}</p>}
            </div>
            {settingsTab === 'api' && <div className="settings-api-connections">
              <section className="settings-api-card"><PlusVibeSettings disabled={apiDisabled}
                onBusyChange={setConnectionBusy} onKeyChange={() => {
                  if (!activeProfile) setCatalog(undefined);
                  setConnectionRevision((revision) => revision + 1);
                }} /></section>
              <section className="settings-api-card">
                <PolzaSettings profile={polza} disabled={apiDisabled} setBusy={setCompatibleBusy} onSaved={(profile) => {
                  setPolza(profile);
                  if (provider === 'polza') {
                    setCatalog(undefined);
                    setModelRefresh((revision) => revision + 1);
                  } else if (profile.hasKey) void selectProvider('polza');
                }} />
              </section>
              <section className="settings-api-card">
                {compatibleLoading ? <p role="status">Загружаем профиль API…</p>
                  : <CompatibleSettings key={compatibleRevision} profile={compatible} busy={compatibleBusy} disabled={apiDisabled}
                    setBusy={setCompatibleBusy} onSaved={(profile) => {
                      if (provider === 'compatible') setCatalog(undefined);
                      setCompatible(profile);
                      setCompatibleRevision((revision) => revision + 1);
                      if (profile.apiType === 'lm-studio' && provider !== 'compatible') void selectProvider('compatible');
                    }} />}
              </section>
            </div>}
          </section>
        </>}
          {settings ? <DictationPanel visible={settingsOpen && settingsTab === 'dictation'} value={preview.dictation} saved={settings.dictation}
            saving={saving} onChange={(dictation) => setPreview((current) => ({ ...current, dictation }))}
            onSave={saveDictationSettings} dictation={dictation} />
            : <section id="settings-panel-dictation" role="tabpanel" aria-labelledby="settings-tab-dictation" hidden={settingsTab !== 'dictation'}>
              <p role="alert">Не удалось загрузить настройки диктовки.</p>
            </section>}
      </Dialog>
      </DialogLayer.Provider>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) {
  throw new Error('Не найден корневой элемент Amadeus');
}

createRoot(root).render(<App />);
