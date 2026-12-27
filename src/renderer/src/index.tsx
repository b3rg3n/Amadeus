import { UpdateButton } from './update-button';
import { Diagnostics } from './diagnostics';
import { CompareChat } from './compare-chat';
import { CloudProviders } from './cloud-providers';
import { uploadModels } from './model-sync';
import { MemoryCards } from './memory-card';
import { Avatar } from './avatar';
import type { AccountState } from '../../shared/account';
import { AccountSettings } from './account-settings';
import { ChatIndicator, useTransfers } from './chat-transfer';
import { useCloudIndex } from './use-cloud-index';
import { visibleSessions } from './feed-cache';
import { LOCAL_PROJECT_ID } from '../../shared/workspace';
import { SearchSettings } from './search-settings';
import { allowedSearch, readSearchPreferences } from '../../shared/search-settings';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { cloudAppearance, DEFAULT_SETTINGS, generationKey, getWindowMaterial, HEX_ACCENT_PATTERN, updateGeneration, type Settings } from '../../shared/settings';
import { getAccentForeground } from './appearance';
import { ChatBackup } from './chat-backup';
import { AdvancedSettings } from './advanced-settings';
import { useWallpaper } from './wallpaper';
import { AppearanceSettings } from './appearance-settings';
import { GitPanel } from './git-panel';
import { Billing } from './billing';
import { ConnectionList, ConnectionSettings } from './connection-settings';
import { restoreConnection, type ConnectionProfile } from '../../shared/connections';
import { allowsProjectTools, type ModelCatalogResult } from '../../shared/model-catalog';
import { autoApprovalSchema, supportsWebSearch, usesProjectTools } from '../../shared/chat-mode';
import { Dialog, DialogLayer } from './dialog';
import { SettingsWriter } from './settings-writer';
import { ComposerGeneration } from './composer-generation';
import { ModelPicker } from './model-picker';
import { useMemo } from 'react';
import { applyModelPreferences, readFavorites, resolveModel, toggleFavorite } from './model-default';
import { ContextMeter } from './context-meter';
import { ProjectDialog } from './project-dialog';
import { SessionDialog } from './session-dialog';
import { SessionFeed } from './session-feed';
import { useWorkspace } from './use-workspace';
import { draftKey, draftPrefix, useTextDrafts } from './text-drafts';
import { useAttachments } from './use-attachments';
import { AttachmentList } from './attachment-list';
import { useDictation } from './use-dictation';
import { DictationPanel, DictationStatistics } from './dictation-settings';
import { SkillsMarketplace } from './skills-marketplace';
import { ComposerSkillsPopover, PinnedSkillChips, SkillSlashMenu, matchingSlashSkills } from './composer-skills';
import { SubagentsIndicator } from './subagents-indicator';
import type { SkillsSnapshot } from '../../shared/skills';
import './styles.css';
import './preferences.css';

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

function App() {
  const [dialogLayer, setDialogLayer] = useState<HTMLDivElement | null>(null);
  const [nativeDialogOpen, setNativeDialogOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try { return JSON.parse(localStorage.getItem('amadeus.panels.v1') ?? '{}').sidebar !== false; }
    catch { return true; }
  });
  useEffect(() => {
    try {
      const key = 'amadeus.panels.v1';
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), sidebar: sidebarOpen }));
    } catch { /* Session only */ }
  }, [sidebarOpen]);
  const [compactSidebar, setCompactSidebar] = useState(false);
  const [compactLayout, setCompactLayout] = useState(() => window.matchMedia('(max-width: 759px)').matches);
  const visibleSidebar = compactLayout ? compactSidebar : sidebarOpen;
  const workspaceRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const composerDockRef = useRef<HTMLElement>(null);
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
  const [writer] = useState(() => new SettingsWriter());
  function persistSettings(next: Settings) {
    return writer.save(settings, next, value => window.amadeus.saveSettings(value));
  }
  const [preview, setPreview] = useState<Settings>(DEFAULT_SETTINGS);
  const [accountView, setAccountView] = useState<'profile'>();
  const [account, setAccount] = useState<AccountState>();
  const [systemName, setSystemName] = useState('Вы');
  useEffect(() => {
    void window.amadeus.getSystemName().then(name => {
      if (name.trim()) setSystemName(name.trim());
    }).catch(() => {});
  }, []);
  const accountUser = account?.user;
  const wallpaper = useWallpaper(account?.signedIn ? account.sync?.owner : undefined);
  const smartOwner = account?.memory?.smart ? account.sync?.owner : undefined;
  useEffect(() => {
    void window.amadeus.account({ action: 'me' }).then(setAccount).catch(() => {});
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<(typeof settingsTabs)[number]['id']>('appearance');
  const [loadFailed, setLoadFailed] = useState(false);
  const [systemBackgroundAvailable, setSystemBackgroundAvailable] = useState(false);
  const [macVibrancyAvailable, setMacVibrancyAvailable] = useState(false);
  const [generationError, setGenerationError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [connections, setConnections] = useState<ConnectionProfile[]>([]);
  const [provider, setProvider] = useState('');
  const [providerSwitching, setProviderSwitching] = useState(true);
  const [providerError, setProviderError] = useState('');
  const [modelCatalog, setCatalog] = useState<ModelCatalogResult>();
  const [modelRefresh, setModelRefresh] = useState(0);
  const [skillsSnapshot, setSkillsSnapshot] = useState<SkillsSnapshot | null>(null);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState('');
  const [pinnedBySession, setPinnedBySession] = useState<Record<string, string[]>>({});
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [projectAction, setProjectAction] = useState<{ id: string; action: 'memory' | 'hide' }>();
  const [sessionAction, setSessionAction] = useState<{ action: 'rename' | 'delete'; id: string; cloud?: import('./session-dialog').CloudTitle }>();
  const history = useWorkspace();
  const activeOwner = account?.signedIn ? account.sync?.owner : undefined;
  const drafts = useTextDrafts(activeOwner);
  const { downloadAttachment } = history;
  const downloadForOwner = useMemo(() => activeOwner
    ? (sessionId: string, runId: string, mediaId: string) => downloadAttachment(activeOwner, sessionId, runId, mediaId)
    : undefined, [activeOwner, downloadAttachment]);
  const data = history.workspace && { ...history.workspace,
    sessions: visibleSessions(history.workspace.sessions, activeOwner, account?.sync?.tracked) };
  const cloudOwner = account?.signedIn && account.sync?.enabled ? account.sync.owner : undefined;
  const cloud = useCloudIndex(cloudOwner, data?.sessions ?? [], account?.signedIn ? account.sync?.owner : undefined);
  const transfer = useTransfers(account?.signedIn ? account.sync?.owner : undefined, cloud.reload, cloud.checked);
  const project = data?.projects.find((item) => item.id === data.selection.projectId);
  const binding = cloudOwner && project?.path && localStorage.getItem(`project-link:${cloudOwner}:${project.id}`);
  const [links, setLinks] = useState<{ owner: string; id: string; chats: string[] }>();
  useEffect(() => {
    if (!binding || !cloudOwner) return;
    let stale = false;
    void window.amadeus.account({ action: 'data', owner: cloudOwner,
      request: { op: 'projects', owner: cloudOwner, id: binding } }).then(result => {
      const linked = result.data?.project;
      if (!stale && linked?.id === binding && result.sync?.owner === cloudOwner)
        setLinks({ owner: cloudOwner, id: binding, chats: linked.chats });
    }).catch(() => { /* Unassigned chats remain accessible from Local chat. */ });
    return () => { stale = true; };
  }, [binding, cloudOwner, cloud.checked, projectAction]);
  const [compareId, compare] = useState<string>();
  const compared = data?.sessions.find(s => s.id === compareId);
  const comparedHead = cloud.linked(compared);
  const actionProject = data?.projects.find(item => item.id === projectAction?.id);
  const byDate = (first: { updatedAt: string }, second: { updatedAt: string }) => second.updatedAt.localeCompare(first.updatedAt);
  const projectSessions = (data?.sessions ?? []).filter((session) => session.projectId === project?.id).sort(byDate);
  const session = projectSessions.find((item) => item.id === data?.selection.sessionId);
  const lastAgent = session?.turns.at(-1);
  const [dismissed, dismiss] = useState<string>();
  const [showArchived, setShowArchived] = useState(false);
  const archived = projectSessions.filter(s => cloud.removed(s)?.everywhere && s.id !== session?.id &&
    !drafts.read(s.id) && !s.turns.some(t => t.status !== 'done' || t.attachments?.length || t.activity?.length));
  const attachments = useAttachments(session ? draftKey(session.id, activeOwner) : undefined);
  const dictation = useDictation();
  const fileInput = useRef<HTMLInputElement>(null);
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const activeProfile = connections.find(row => row.slot === provider);
  const providerId = activeProfile?.id ?? '';
  const preferences = session?.preferences?.[providerId];
  const rememberedModel = preferences?.modelId ?? (session?.providerId === providerId ? session.modelId || undefined : undefined);
  const catalog = modelCatalog?.ok ? modelCatalog.models : [];
  const backgroundId = settings?.backgroundModels?.[providerId] ?? '';

  async function selectBackgroundModel(id: string) {
    if (!settings || !providerId || apiDisabled) return;
    const backgroundModels = { ...settings.backgroundModels };
    if (id) backgroundModels[providerId] = id;
    else delete backgroundModels[providerId];
    setSaving(true);
    setProviderError('');
    try {
      const saved = await persistSettings({ ...settings, backgroundModels });
      setSettings(saved);
      const stars = readFavorites(providerId);
      void uploadModels(account?.sync?.owner, providerId, { favorites: stars, backgroundModel: backgroundId || null },
        { favorites: stars, backgroundModel: saved.backgroundModels?.[providerId] ?? null });
      setPreview(current => ({ ...current, backgroundModels: saved.backgroundModels }));
    } catch {
      setProviderError('Не удалось сохранить вспомогательную модель.');
    } finally {
      setSaving(false);
    }
  }
  const [searchSettings, setSearchSettings] = useState(() => readSearchPreferences(localStorage));
  const local = activeProfile?.fields === 'local';
  const [defaultRevision, refreshDefault] = useState(0);
  const favorites = useMemo(() => readFavorites(providerId), [providerId, defaultRevision]);
  const defaultId = catalog.length ? favorites.find(id => catalog.some(m => m.id === id)) : favorites[0];
  const modelId = activeProfile?.fields === 'openai' && rememberedModel ? rememberedModel
    : resolveModel(catalog, rememberedModel, defaultId ?? '', local, !!activeProfile?.manualModel);
  const optionsKey = generationKey(providerId, modelId);
  function changeFavorite(id: string) {
    if (!session || !providerId || !id) return;
    const next = toggleFavorite(providerId, favorites, id);
    const backgroundModel = backgroundId || null;
    void uploadModels(account?.sync?.owner, providerId, { favorites, backgroundModel }, { favorites: next, backgroundModel });
    refreshDefault(n => n + 1);
    if (!local && modelId && rememberedModel !== modelId) {
      history.updatePreferences(session.id, providerId, { modelId });
    }
  }
  const selectedModel = catalog.find(item => item.id === modelId);
  const webUnavailable = !session ? 'Откройте сессию.' : !modelId ? 'Выберите модель.'
    : selectedModel?.capabilities.tools === false ? 'Модель не поддерживает вызов инструментов.' : '';
  const projectModeUnavailable = !project?.path ? 'Для режимов «План» и «Агент» откройте папку проекта.'
    : webUnavailable || (!allowsProjectTools(selectedModel, local) ? 'Провайдер не подтвердил поддержку вызова инструментов для этой модели.' : '');
  const lastTurn = session?.turns.at(-1);
  const savedMode = preferences?.mode ?? (lastTurn?.providerId === providerId ? lastTurn.mode : undefined);
  const mode = !project?.path || savedMode === 'web' || savedMode === 'commands' ? 'chat' : savedMode ?? 'agent';
  const modeDisabled = !providerId || !session || Boolean(history.runningId) || history.busy || providerSwitching;
  function switchMode(next: 'chat' | 'agent' | 'plan') {
    if (!session || modeDisabled || mode === next) return;
    history.updatePreferences(session.id, providerId, { mode: next });
  }
  const autoApproval = mode === 'agent' ? preferences?.autoApproval ?? 'ask' : 'ask';
  const modeError = usesProjectTools(mode) ? projectModeUnavailable : '';
  const draft = session ? drafts.read(session.id) : '';
  const attempted = useRef(''), titleAttempt = useRef('');
  const remoteSession = cloud.linked(session);
  useEffect(() => {
    if (!session || !remoteSession || !cloudOwner || sessionAction || history.busy || history.runningId ||
        draft || attachments.files.length || attachments.loading || dictation.phase !== 'idle' || cloud.failed) return;
    const status = cloud.status(session);
    if (cloud.blocked(session)) return;
    const { expectedTitle, revision, id } = remoteSession;
    const baseline = `agreed-title:${cloudOwner}:${session.id}:${id}`;
    const key = `${baseline}:${revision}`;
    if (expectedTitle === session.title) {
      if (localStorage.getItem(baseline) !== expectedTitle) localStorage.setItem(baseline, expectedTitle);
    } else if (localStorage.getItem(baseline) === session.title && titleAttempt.current !== key) {
      titleAttempt.current = key;
      void history.renameSession(session.id, expectedTitle);
      return;
    }
    const head = status?.head ?? (!status?.waiting && !status?.error && remoteSession.lastRunId === session.turns.at(-1)?.runId &&
      (session.appliedFeed?.owner !== cloudOwner || session.appliedFeed.revision !== revision)
      ? { id, revision, syncKey: session.syncKey ?? session.id } : undefined);
    if (head && attempted.current !== key) {
      attempted.current = key;
      void history.pull(cloudOwner, head, session);
    }
  }, [cloudOwner, session, remoteSession?.revision, sessionAction, history.busy, history.runningId,
    draft, attachments.files.length, attachments.loading, dictation.phase, cloud.failed, cloud.checked]);
  const modeNotice = mode === 'chat' ? webUnavailable : modeError || (
    local && selectedModel?.capabilities.trainedForTools === false
      ? 'Модель не обучалась вызову инструментов. В LM Studio они могут работать нестабильно.' : '');
  const canSend = Boolean(!saving && session && modelId.trim() && (draft.trim() || attachments.files.length) && !attachments.loading && dictation.phase === 'idle'
    && !history.runningId && !history.busy && !providerSwitching && !modeError
    && activeProfile && !connectionBusy && (activeProfile.storage === 'encrypted' || activeProfile.storage === 'memory'
      || (activeProfile.fields !== 'key' && activeProfile.storage === 'none')));
  const settingsBusy = saving || connectionBusy || providerSwitching;
  const apiDisabled = settingsBusy || Boolean(history.runningId);

  async function selectProvider(row: ConnectionProfile) {
    if (!row.id || row.unavailable) return;
    const next = row.slot;
    setProviderError('');
    setProviderSwitching(true);
    try {
      await window.amadeus.setBillingProvider(row.billing ? row.id : null);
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
    if (session) drafts.edit(session.id, () => value);
  }

  const targetSession = projectSessions.find(item => item.id === sessionAction?.id);

  function openSessionDialog(action: 'rename' | 'delete', id: string) {
    document.getElementById(`actions-${id}`)?.hidePopover();
    history.clearError();
    setSessionAction({ action, id, cloud: cloud.linked(projectSessions.find(s => s.id === id)) });
  }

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
  }, [project?.id, settings?.projectRulesEnabled]);

  const effectivePinnedSkills = useMemo(() => {
    if (!session) return [];
    const ids = pinnedBySession[session.id] ?? [];
    if (!skillsSnapshot) return [];
    return ids.filter((id) => skillsSnapshot.skills.some((skill) => skill.id === id && skill.installed && skill.enabled));
  }, [session, pinnedBySession, skillsSnapshot]);

  const slashMatches = useMemo(() => (
    slashDismissed || !skillsSnapshot ? [] : matchingSlashSkills(draft, skillsSnapshot.skills)
  ), [draft, slashDismissed, skillsSnapshot]);

  useEffect(() => {
    setSlashIndex(0);
    if (!draft.startsWith('/')) setSlashDismissed(false);
  }, [draft]);

  function selectSlashSkill(id: string) {
    setDraft(`/${id} `);
    setSlashDismissed(true);
    messageInput.current?.focus();
  }

  function togglePinSkill(id: string) {
    if (!session) return;
    setPinnedBySession((current) => {
      const list = current[session.id] ?? [];
      if (list.includes(id)) return { ...current, [session.id]: list.filter((item) => item !== id) };
      if (list.length >= 5) return current;
      return { ...current, [session.id]: [...list, id] };
    });
  }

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

  function openSkillsMarketplace() {
    setPreview(settings ?? DEFAULT_SETTINGS);
    setSettingsTab('skills');
    setSettingsOpen(true);
    void refreshSkills();
  }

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

  useEffect(() => {
    void window.amadeus.getVersion().then(
      (version) => setVersionLabel(`Версия ${version}`),
      () => setVersionLabel('Версия недоступна'),
    );
  }, []);

  useEffect(() => {
    void window.amadeus.loadSettings().then(setSettings, () => setLoadFailed(true));
    let cancelled = false;
    void window.amadeus.connections().then(async rows => {
      if (cancelled) return;
      setConnections(rows);
      const saved = localStorage.getItem('amadeus.activeProvider');
      const row = restoreConnection(rows, saved);
      if (!row || row.unavailable) throw new Error();
      await selectProvider(row);
    }).catch(() => setProviderError('Не удалось восстановить подключение API.'))
      .finally(() => {
        if (cancelled) return;
        setProviderSwitching(false);
      });
    void window.amadeus.supportsSystemBackground().then(setSystemBackgroundAvailable, () => {});
    void window.amadeus.supportsMacVibrancy?.().then(setMacVibrancyAvailable, () => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => window.amadeus.onNativeDialog(setNativeDialogOpen), []);

  function openSettings() {
    if (saving) return;
    setPreview(settings ?? DEFAULT_SETTINGS);
    setSettingsTab(loadFailed ? 'api' : 'appearance');
    setSettingsOpen(true);
  }

  function hasAppearanceChanges(saved: Settings, draft: Settings): boolean {
    return saved.accent !== draft.accent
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

  const owner = account?.signedIn ? account.sync?.owner : undefined;
  const [appearanceNotice, setAppearanceNotice] = useState('');
  const appearanceRequest = useRef(0);
  const loadedOwner = useRef<string | undefined>(undefined);
  useEffect(() => {
    loadedOwner.current = undefined;
    setAppearanceNotice('');
    return () => { appearanceRequest.current++; };
  }, [owner]);

  useEffect(() => {
    if (!owner || !settings || settingsOpen || loadedOwner.current === owner) return;
    const token = ++appearanceRequest.current;
    void (async () => {
      try {
        const result = await window.amadeus.account({ action: 'appearance', owner });
        if (appearanceRequest.current !== token) return;
        loadedOwner.current = owner;
        if (result.sync?.owner !== owner || result.appearance === undefined) throw Error();
        if (result.appearance && JSON.stringify(result.appearance) !== JSON.stringify(cloudAppearance.parse(settings))) {
          const saved = await persistSettings({ ...settings, ...result.appearance });
          setSettings(saved);
        }
      } catch {
        if (appearanceRequest.current === token) {
          loadedOwner.current = owner;
          setAppearanceNotice('Не удалось загрузить оформление из облака. Используются настройки устройства.');
        }
      }
    })();
    return () => { appearanceRequest.current++; };
  }, [owner, settings, settingsOpen]);

  async function saveAppearance(next: Settings) {
    const token = ++appearanceRequest.current;
    loadedOwner.current = owner;
    setSaving(true);
    try {
      const base = settings ?? DEFAULT_SETTINGS;
      const saved = await persistSettings({
        ...base,
        accent: next.accent,
        interfaceStyle: next.interfaceStyle,
        windowBackground: next.windowBackground,
        surfaceOpacity: next.surfaceOpacity,
        wallpaperDim: next.wallpaperDim,
        wallpaperBlur: next.wallpaperBlur,
        messageOpacity: next.messageOpacity,
        discordRpcEnabled: next.discordRpcEnabled,
      });
      setSettings(saved);
      if (owner && token === appearanceRequest.current) {
        const value = cloudAppearance.parse(saved);
        const result = await window.amadeus.account({ action: 'appearance', owner, value }).catch(() => undefined);
        if (token !== appearanceRequest.current) return;
        if (result?.sync?.owner !== owner || !result.appearance) {
          setAppearanceNotice('Сохранено только на устройстве. Для повторной отправки нажми «Сохранить» ещё раз.');
          return;
        }
      }
      setAppearanceNotice('');
      setSettingsOpen(false);
    } finally { setSaving(false); }
  }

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

  const appearance = settingsOpen ? preview : settings ?? DEFAULT_SETTINGS;
  const windowMaterial = getWindowMaterial(appearance, systemBackgroundAvailable);
  const macGlassActive = macVibrancyAvailable && appearance.interfaceStyle === 'liquid-glass';
  const effectiveMaterial = macGlassActive ? 'vibrancy' : windowMaterial;
  useEffect(() => {
    if (!settings) return;
    void window.amadeus.previewWindowBackground?.({
      interfaceStyle: appearance.interfaceStyle,
      windowBackground: appearance.windowBackground,
    }).catch(() => {});
  }, [settings, appearance.interfaceStyle, appearance.windowBackground, systemBackgroundAvailable, macVibrancyAvailable]);
  useEffect(() => {
    const pane = workspaceRef.current;
    const header = headerRef.current;
    const dock = composerDockRef.current;
    if (!pane || !header || !dock) return;
    if (appearance.interfaceStyle !== 'liquid-glass') return;
    const measure = () => {
      // Read both dimensions before invalidating styles on the workspace subtree.
      const top = `${Math.ceil(header.offsetTop + header.offsetHeight)}px`;
      const bottom = `${Math.ceil(dock.offsetHeight)}px`;
      if (pane.style.getPropertyValue('--workspace-header-h') !== top) pane.style.setProperty('--workspace-header-h', top);
      if (pane.style.getPropertyValue('--workspace-composer-h') !== bottom) pane.style.setProperty('--workspace-composer-h', bottom);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [appearance.interfaceStyle]);
  const appearanceStyle = {
    '--accent': appearance.accent,
    '--accent-foreground': getAccentForeground(appearance.accent),
    '--surface-opacity': `${appearance.surfaceOpacity}%`,
    '--wallpaper-shade': `rgb(8 9 16 / ${appearance.wallpaperDim}%)`,
    '--wallpaper-blur': `${appearance.wallpaperBlur}px`,
    '--composer-alpha': appearance.messageOpacity[appearance.interfaceStyle].composer / 100,
    '--composer-opacity': `${appearance.messageOpacity[appearance.interfaceStyle].composer}%`,
    '--user-opacity': `${appearance.messageOpacity[appearance.interfaceStyle].user}%`,
    '--assistant-opacity': `${appearance.messageOpacity[appearance.interfaceStyle].assistant}%`,
  } as CSSProperties;

  const renderLocal = (row: ConnectionProfile) => <ConnectionSettings key={`${row.slot}:${row.id}:${row.name}:${row.baseURL}`}
    row={row} disabled={apiDisabled} setBusy={setConnectionBusy} onSaved={async (next, removed) => {
      if (next.fields === 'openai') {
        setConnections(await window.amadeus.connections());
        if (!next.id && provider === next.slot) {
          setCatalog(undefined);
          setProvider('');
          localStorage.removeItem('amadeus.activeProvider');
          return;
        }
      } else setConnections(rows => rows.map(item => item.slot === next.slot ? next : item));
      if (provider === next.slot) {
        setCatalog(undefined);
        setModelRefresh(value => value + 1);
      } else if (!removed && next.activateOnSave) await selectProvider(next);
    }} />;

  return (
    <div
      className="app-shell"
      data-window-background={effectiveMaterial === 'none' ? 'solid' : 'system'}
      data-window-material={effectiveMaterial}
      data-platform={macVibrancyAvailable ? 'mac' : systemBackgroundAvailable ? 'win' : 'other'}
      data-interface-style={appearance.interfaceStyle}
      data-native-dialog-open={nativeDialogOpen || undefined}
      style={appearanceStyle}
    >
      <DialogLayer.Provider value={dialogLayer}>
      <div className="app-content">
      <aside className="sidebar" id="session-sidebar" aria-label="Проекты и сессии" inert={!visibleSidebar}>
        <div className="sidebar-header">
          <button type="button" className="project-trigger" popoverTarget="project-list" disabled={!data || history.busy}
            aria-label={`Проект: ${project?.name ?? 'Проекты'}`} title={project?.path ?? undefined}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
            <span>{project?.name ?? 'Локальный чат'}</span>
            <svg className="project-chevron" width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 8 4 4 4-4" />
            </svg>
          </button>
          <button type="button" className="new-session-button" title="Новый чат" aria-label="Новая сессия" disabled={!data || history.busy}
            onClick={() => void history.createSession()}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </button>
          {compactLayout && <button type="button" className="sidebar-close" aria-label="Свернуть боковую панель" onClick={() => setCompactSidebar(false)}>×</button>}
          <div id="project-list" popover="auto" aria-label="Проекты" role="group">
            {data?.projects.map(item => {
              const active = item.id === project?.id;
              const menuId = `project-actions-${item.id}`;
              const edit = (action: 'memory' | 'hide') => {
                document.getElementById('project-list')?.hidePopover();
                history.clearError();
                setProjectAction({ id: item.id, action });
              };
              return <div className="project-row" key={item.id} onContextMenu={event => {
                if (!item.path) return;
                event.preventDefault();
                if (!document.getElementById(menuId)?.matches(':popover-open')) {
                  event.currentTarget.querySelector<HTMLButtonElement>('.session-more')?.click();
                }
              }}>
                <button type="button" aria-current={active} title={item.path ?? undefined} disabled={history.busy}
                  onClick={event => {
                    event.currentTarget.closest<HTMLElement>('#project-list')?.hidePopover();
                    if (active) return;
                    const mostRecent = data.sessions.filter(s => s.projectId === item.id).sort(byDate)[0];
                    void history.select({ projectId: item.id, sessionId: mostRecent?.id ?? null });
                  }}>{item.name}</button>
                {item.path && <>
                  <button type="button" className="session-more" aria-label={`Действия: ${item.name}`}
                    disabled={history.busy || !!history.runningId} popoverTarget={menuId}>⋯</button>
                  <div id={menuId} className="session-actions" popover="auto">
                    <button type="button" disabled={history.busy || !!history.runningId} onClick={() => edit('memory')}>
                      Память проекта…{item.memory?.enabled ? ' ✓' : ''}</button>
                    <button type="button" disabled={history.busy || !!history.runningId} onClick={() => edit('hide')}>Убрать из списка…</button>
                  </div>
                </>}
              </div>;
            })}
            <button type="button" disabled={history.busy} onClick={event => {
              event.currentTarget.parentElement?.hidePopover();
              void history.openProject();
            }}>+ Открыть папку…</button>
          </div>
        </div>
        <div className="session-heading">
          <h2>Чаты</h2>
          {cloudOwner && <button type="button" disabled={cloud.checking} aria-label="Проверить изменения чатов"
            title={['Проверить изменения чатов', cloud.checked && `Последняя проверка: ${new Date(cloud.checked).toLocaleTimeString()}`,
              `В очереди: ${cloud.pending ?? '—'}`, cloud.error].filter(Boolean).join('\n')}
            onClick={() => { attempted.current = ''; cloud.reload(); }}>
            {cloud.checking ? '↻' : cloud.failed || cloud.error ? '⚠' : cloud.pending ? '↑' : '☁'}
          </button>}
        </div>
        <div className="session-list">
          {!!cloud.pending && <small>В очереди отправки: {cloud.pending}</small>}
          {cloudOwner && cloud.failed && <small role="status">Не удалось обновить список из облака.</small>}
          {cloudOwner && project && cloud.missing.filter(head => project.id === LOCAL_PROJECT_ID ||
            (links?.owner === cloudOwner && links.id === binding && links.chats.includes(head.id))).map(head => (
            <div key={head.syncKey} className="session-row">
              <button type="button" className="session-other" disabled={history.busy}
                title={`${head.title} · Скачать на устройство. Копия останется после выхода.`}
                onClick={() => {
                  if (!project.path || window.confirm(`Открыть историю в проекте «${project.name}»? Проверь сообщения перед работой с агентом.`))
                    void history.pull(cloudOwner, head, undefined, project.id);
                }}><ChatIndicator event={transfer(head.syncKey)} download />{head.title}</button>
            </div>
          ))}
          {archived.length > 0 && <button type="button" onClick={() => setShowArchived(v => !v)}>
            {showArchived ? 'Скрыть архив' : 'Удалены в аккаунте'} ({archived.length})</button>}
          {projectSessions.filter(s => showArchived || !archived.includes(s)).map(item => {
            const status = cloud.status(item);
            const remote = cloud.linked(item);
            const mismatch = remote && remote.expectedTitle !== item.title;
            return <div key={item.id} className="session-row">
              <button type="button" title={status ? `${item.title} · ${status.label}${mismatch ? ` · В аккаунте: ${remote.expectedTitle}` : ''}` : item.title}
                className={item.id === session?.id ? 'session-active' : 'session-other'}
                aria-current={item.id === session?.id} disabled={history.busy}
                onClick={() => cloudOwner && status?.head && item.id !== history.runningId
                  ? void history.pull(cloudOwner, status.head, item)
                  : void history.select({ projectId: item.projectId, sessionId: item.id })}
              ><ChatIndicator event={transfer(item.id)} download={!!status?.head}
                waiting={status?.waiting && !status.generating && !status.head} error={status?.error ? status.label : undefined} />{item.title}{item.id === history.runningId && ' …'}</button>
              <button type="button" className="session-more" disabled={history.busy}
                aria-label={`Действия: ${item.title}`} popoverTarget={`actions-${item.id}`}>⋯</button>
              <div id={`actions-${item.id}`} popover="auto" className="session-actions">
                {cloudOwner && remote && !status?.waiting && !status?.error && <button type="button" disabled={history.busy || !!history.runningId}
                  onClick={() => void history.pull(cloudOwner, { id: remote.id, revision: remote.revision, syncKey: item.syncKey ?? item.id }, item)}>Обновить вложения и журнал из облака</button>}
                {cloudOwner && remote && !cloud.removed(item) && (status?.error || transfer(item.id)?.progress === 'error') &&
                  <button type="button" disabled={history.busy || !!history.runningId || typeof transfer(item.id)?.progress === 'number'}
                    onClick={async () => {
                      if (!window.confirm(`Сохранить «${item.title}» в облаке? Отправится вся история, включая ошибки, отмены и возможные фрагменты файлов. Вложения и журнал — по разрешениям аккаунта.`)) return;
                      try {
                        const result = await window.amadeus.account({ action: 'data', owner: cloudOwner, request: { op: 'upload', id: item.id } });
                        if (result.data?.conflict) compare(item.id);
                        else if (!result.data?.uploaded) window.alert(result.message || 'Не удалось сохранить чат.');
                      } catch { window.alert('Не удалось отправить чат.'); }
                      finally { cloud.reload(); }
                    }}>Сохранить в облаке…</button>}
                <button type="button" disabled={history.busy} onClick={() => compare(item.id)} hidden={!cloud.linked(item)}>Сравнить с облаком…</button>
                <button type="button" disabled={history.busy} onClick={() => openSessionDialog('rename' , item.id)}>Переименовать</button>
                <button type="button" disabled={history.busy || item.id === history.runningId}
                  onClick={() => openSessionDialog('delete', item.id)}>Удалить</button>
              </div>
            </div>
          })}
          {history.error && !sessionAction && <p role="alert">{history.error}</p>}
          {!data && history.error && <button type="button" disabled={history.busy} onClick={() => void history.load()}>Повторить загрузку</button>}
          {!!data?.skippedSessions && <p role="status">Не удалось открыть некоторые файлы сессий.</p>}
          {history.historyError && <p role="alert">Не удалось записать историю на диск.</p>}
        </div>
        <footer className="sidebar-footer">
          <div className="sidebar-footer-row">
            <button type="button" className="profile-button" aria-haspopup="dialog" aria-controls="account-dialog"
              title="Открыть профиль" onClick={() => setAccountView('profile')}>
              <Avatar user={accountUser} /><span>{accountUser?.name || 'Аккаунт'}</span>
            </button>
            <button
              type="button"
              className="settings-icon-button"
              aria-label="Настройки"
              title="Настройки"
              disabled={!settings && !loadFailed}
              aria-haspopup="dialog"
              aria-controls="settings-dialog"
              onClick={openSettings}
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
              </svg>
            </button>
          </div>
          {loadFailed && <small role="alert">Не удалось загрузить настройки.</small>}
          <UpdateButton label={versionLabel} />
        </footer>
      </aside>

      <main ref={workspaceRef} className="workspace" aria-labelledby="session-title" data-empty={!session?.turns.length || undefined} data-file-drag={draggingFiles || undefined}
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
        {wallpaper.layer}
        <header ref={headerRef} className="workspace-header">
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
          <div className="workspace-heading">
            <h1 id="session-title" title={session?.title}>{session?.title ?? 'Новый чат'}</h1>
            {project?.path && !visibleSidebar && <span className="header-project" title={project.path}>{project.name}</span>}
          </div>
          <div className="header-actions">
            <SubagentsIndicator items={session && history.subagentsSessionId === session.id ? history.subagents : []} />
            {project?.path && <GitPanel key={project.id} id={project.id} commit={mode === 'agent'} locked={history.busy || !!history.runningId} />}
            {activeProfile?.billing && <Billing owner={activeOwner} key={`${providerId}:${activeOwner}`} providerId={providerId} />}
          </div>
        </header>

        <SessionFeed user={accountUser} systemName={systemName} key={session?.id} session={session} stream={history.stream} ready={Boolean(data)} pendingEdit={history.pendingEdit} editOutcome={history.editOutcome} onEditDecision={history.decideEdit}
          onDownloadAttachment={downloadForOwner} />

        <footer ref={composerDockRef} className="composer-dock">
          {computerUse !== 'off' && !history.runningId && <div className="composer-banner">
            Computer Use · {computerUse === 'once' ? 'следующий запрос' : 'весь сеанс'} · автоклики
            <button type="button" onClick={()=>setComputerUse('off')}>Отключить</button>
          </div>}
          {project?.path && project.memory?.enabled && !history.runningId && !history.busy && lastAgent?.mode === 'agent' && lastAgent.status === 'done' && dismissed !== lastAgent.runId && !localStorage.getItem(`summary-skip:${project.id}:${lastAgent.runId}`) && <div className="composer-banner">
            <span className="composer-banner-text">Обновить память проекта?</span>
            <div className="composer-banner-actions">
              <button type="button" onClick={() => setProjectAction({id: project.id, action:'memory'})}>Обновить</button>
              <button type="button" aria-label="Скрыть предложение" onClick={() => { dismiss(lastAgent.runId); localStorage.setItem(`summary-skip:${project.id}:${lastAgent.runId}`, '1'); }}>×</button>
            </div>
          </div>}
          {smartOwner && <MemoryCards key={smartOwner} owner={smartOwner} sessionId={mode === 'chat' ? session?.id : undefined} />}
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
            {session && drafts.transcript(session.id) && <details key={draftKey(session.id, activeOwner)} className="attachment-status">
              <summary>Последняя расшифровка</summary>
              <textarea aria-label="Последняя расшифровка" readOnly rows={3} value={drafts.transcript(session.id)}
                onFocus={event => event.currentTarget.select()} />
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
              {activeProfile ? <ModelPicker
                key={`${providerId}:${modelRefresh}`}
                profile={activeProfile}
                selectedId={modelId}
                favorites={favorites}
                onFavorite={changeFavorite}
                onSelect={(id) => {
                  if (session) history.updatePreferences(session.id, providerId, { modelId: id });
                }}
                onCatalogChange={setCatalog}
                disabled={!providerId || !session || Boolean(history.runningId) || providerSwitching}
              /> : <span className="composer-no-provider">{providerSwitching ? 'Загрузка API…' : 'Выберите подключение в настройках'}</span>}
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
                    if (!session || !text.trim()) return;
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
      </main>
      </div>
      <div className="dialog-layer" ref={setDialogLayer} />

      {compared && comparedHead && <CompareChat key={comparedHead.owner + compared.id} owner={comparedHead.owner} id={comparedHead.id} local={compared} close={() => { compare(undefined); cloud.reload(); }} open={history.openCopy} />}
      {actionProject?.path && projectAction && <ProjectDialog sessions={data?.sessions ?? []} destination={{providerId, modelId, target: backgroundId || modelId, name: activeProfile?.name ?? providerId}} key={actionProject.id + activeOwner} owner={activeOwner} catalog={cloud.catalog}
        links={(data?.sessions ?? []).filter(s => s.projectId === actionProject.id).flatMap(s => {
          const head = cloud.linked(s);
          return head ? [{ id: head.id, title: s.title }] : [];
        })} project={actionProject} action={projectAction.action}
        busy={history.busy} error={history.error} save={history.changeProject} close={() => setProjectAction(undefined)} />}
      <SessionDialog
        action={sessionAction?.action}
        session={targetSession}
        cloud={sessionAction?.cloud?.owner === cloudOwner ? sessionAction?.cloud : undefined}
        busy={history.busy}
        error={history.error}
        onClose={() => setSessionAction(undefined)}
        onConfirm={async (title, both) => {
          if (!targetSession) return false;
          if (sessionAction?.action === 'rename') {
            const remote = both && sessionAction.cloud?.owner === cloudOwner ? sessionAction.cloud : undefined;
            const saved = await history.renameSession(targetSession.id, title, remote);
            if (remote) cloud.reload();
            return saved;
          }
          const remote = both ? sessionAction?.cloud : undefined;
          if (both && (!remote || remote.owner !== cloudOwner || !remote.lastRunId || remote.lastRunId !== targetSession.turns.at(-1)?.runId)) return false;
          const deleted = await history.deleteSession(targetSession.id, () => cloud.hide(targetSession), remote);
          if (remote) cloud.reload();
          if (deleted) { drafts.forget(targetSession.id); attachments.clear(draftPrefix(targetSession.id)); }
          return deleted;
        }}
      />

      <Dialog id="account-dialog" className="settings-dialog" labelledBy="account-title" open={accountView === 'profile'} onCancel={() => setAccountView(undefined)}>
        {accountView === 'profile' && <>
          <header className="settings-header">
            <h2 id="account-title">Аккаунт</h2>
            <button type="button" aria-label="Закрыть аккаунт" onClick={() => setAccountView(undefined)}>×</button>
          </header>
          <div className="account-scroll">
          <AccountSettings recovery={cloudOwner && cloud.hidden.length > 0 ? <details>
            <summary>Скрытые на устройстве ({cloud.hidden.length})</summary>
            {cloud.hidden.map(row => <p key={row.syncKey}>{row.title}{' '}
              <button type="button" onClick={() => cloud.restore(row.syncKey)}>Вернуть в список</button>
            </p>)}
          </details> : null} destination={{ providerId, modelId, target: backgroundId || modelId, name: connections.find(row => row.id === providerId)?.name ?? providerId }} chats={data?.sessions.filter(chat => data.projects.some(p => p.id === chat.projectId)) ?? []} onUser={setAccount} current={session} onImport={history.openCopy} />
          </div>
        </>}
      </Dialog>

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
                {settings ? <AdvancedSettings aiTitles={settings.aiTitles} subagentsEnabled={settings.subagentsEnabled} full={settings.fullHistory} shared={settings.sharedHistory} value={settings.limits} busy={settingsBusy}
                  target={providerId && modelId.trim() ? { key: optionsKey, name: `${activeProfile?.name ?? providerId} · ${modelId}`,
                    options: settings.generation?.[optionsKey], reasoning: catalog.find(m => m.id === modelId)?.capabilities.reasoning } : undefined}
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
              <section id="settings-panel-api" role="tabpanel" aria-labelledby="settings-tab-api" hidden={settingsTab !== 'api'}>
                <div className="settings-api-card">
                  <h3>Активное подключение</h3>
                  <div className="settings-provider-controls">
                    <select aria-label="Провайдер API" value={providerId} disabled={apiDisabled} onChange={(event) => {
                      const id = event.currentTarget.value;
                      const row = connections.find(item => item.id === id);
                      if (row) void selectProvider(row);
                    }}>
                      {!activeProfile && <option value="" disabled>Выберите подключение</option>}
                      {connections.map(row => row.id && <option key={row.slot} value={row.id} disabled={row.unavailable}>{row.name}</option>)}
                    </select>
                    <button type="button" disabled={!modelCatalog || apiDisabled} onClick={() => {
                      setCatalog(undefined);
                      setModelRefresh((revision) => revision + 1);
                    }}>Обновить модели</button>
                  </div>
                  <p role="status">{providerSwitching ? 'Переключаем провайдера…' : !modelCatalog ? 'Загружаем модели…'
                    : modelCatalog.ok ? `Моделей в списке: ${modelCatalog.models.length}`
                    : modelCatalog.reason === 'no-key' ? 'Добавьте API-ключ для загрузки моделей.' : 'Не удалось загрузить список моделей.'}</p>
                  {settingsTab === 'api' && activeProfile && settings && <>
                    <label className="pref-field">Модель для названий чатов
                      <select value={backgroundId} disabled={apiDisabled || (!catalog.length && !backgroundId)}
                        onChange={event => void selectBackgroundModel(event.currentTarget.value)}>
                        <option value="">Использовать текущую модель</option>
                        {backgroundId && !catalog.some(item => item.id === backgroundId) &&
                          <option disabled value={backgroundId}>{backgroundId} — нет в списке</option>}
                        {catalog.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
                      </select>
                    </label>
                    <p>Названия новых сессий создаются отдельным запросом в этом подключении. Если модель недоступна, останется название из первого сообщения.</p>
                  </>}
                  {providerError && <p role="alert">{providerError}</p>}
                </div>
                {settingsTab === 'api' && <div className="settings-api-connections">
                  {account?.sync ? <CloudProviders renderLocal={renderLocal} key={account.sync.owner} owner={account.sync.owner} rows={connections} disabled={apiDisabled || !settings}
                    backgrounds={settings?.backgroundModels ?? {}}
                    onApply={async (id, stars, background) => {
                      if (!settings || apiDisabled) throw new Error();
                      const backgroundModels = { ...settings.backgroundModels };
                      if (background) backgroundModels[id] = background;
                      else delete backgroundModels[id];
                      setSaving(true);
                      try {
                        await applyModelPreferences(id, stars, async () => {
                          const saved = await persistSettings({ ...settings, backgroundModels });
                          setSettings(saved);
                          setPreview(current => ({ ...current, backgroundModels: saved.backgroundModels }));
                        });
                      } finally { refreshDefault(n => n + 1); setSaving(false); }
                    }}
                    onRestored={async slot => {
                      setConnections(await window.amadeus.connections());
                      if (provider === slot) { setCatalog(undefined); setModelRefresh(value => value + 1); }
                    }} /> : <ConnectionList rows={connections} renderLocal={renderLocal} />}
                </div>}
              </section>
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
      </DialogLayer.Provider>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) {
  throw new Error('Не найден корневой элемент Amadeus');
}

createRoot(root).render(<App />);
