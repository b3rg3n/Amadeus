import { TeamPicker } from './team-picker';
import { useSettings } from './use-settings';
import { useSkills } from './use-skills';
import { useProvider } from './use-provider';
import { useAppearance } from './use-appearance';
import { useChatSync } from './use-chat-sync';
import { CompareChat } from './compare-chat';
import type { AccountState } from '../../shared/account';
import { AccountSettings } from './account-settings';
import { useTransfers } from './chat-transfer';
import { useCloudIndex } from './use-cloud-index';
import { visibleSessions } from './feed-cache';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useWallpaper } from './wallpaper';
import { WorkspaceHeader } from './workspace-header';
import { Dialog, DialogLayer } from './dialog';
import { SettingsDialog, useSettingsNavigation } from './settings-dialog';
import { ProjectDialog } from './project-dialog';
import { SessionDialog } from './session-dialog';
import { SessionFeed } from './session-feed';
import { useWorkspace } from './use-workspace';
import { draftKey, draftPrefix, useTextDrafts } from './text-drafts';
import { useAttachments } from './use-attachments';
import { useDictation } from './use-dictation';
import { useWorkspaceLayout } from './use-workspace-layout';
import { Workspace } from './workspace';
import { Sidebar, byDate } from './sidebar';
import { Composer } from './composer';
import './styles.css';
import './preferences.css';

function App() {
  const [dialogLayer, setDialogLayer] = useState<HTMLDivElement | null>(null);
  const [nativeDialogOpen, setNativeDialogOpen] = useState(false);
  const [versionLabel, setVersionLabel] = useState('Загрузка версии…');
  const state = useSettings();
  const { settings, saving, loadFailed, searchSettings, saveSettings } = state;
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
  const projectSessions = (data?.sessions ?? []).filter((session) => session.projectId === project?.id).sort(byDate);
  const session = projectSessions.find((item) => item.id === data?.selection.sessionId);
  const archived = projectSessions.filter(s => cloud.removed(s)?.everywhere && s.id !== session?.id &&
    !drafts.read(s.id) && !s.turns.some(t => t.status !== 'done' || t.attachments?.length || t.activity?.length));
  const attachments = useAttachments(session ? draftKey(session.id, activeOwner) : undefined);
  const dictation = useDictation(settings?.dictation);
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const api = useProvider({ session, owner: account?.sync?.owner, settings, updatePreferences: history.updatePreferences });
  const { connections, connectionBusy, providerSwitching, activeProfile, providerId, backgroundId, model } = api;
  const { modelId } = model;
  const preferences = session?.preferences?.[providerId];
  const lastTurn = session?.turns.at(-1);
  const savedMode = preferences?.mode ?? (lastTurn?.providerId === providerId ? lastTurn.mode : undefined);
  const mode = !project?.path || savedMode === 'web' || savedMode === 'commands' ? 'chat' : savedMode ?? 'agent';
  const draft = session ? drafts.read(session.id) : '';
  const [rollback, setRollback] = useState<import('../../shared/account').Rollback>();
  const rollbackBusy = history.busy || !!history.runningId || history.subagents.some(item => item.status === 'running');
  const reloadCloud = useChatSync({ cloudOwner, session, sessionAction: !!sessionAction || !!rollback, draft, cloud, history, attachments, dictation });
  const skills = useSkills(state, project?.id);
  const navigation = useSettingsNavigation(state, skills.refreshSkills);
  const { openSettings, openSkillsMarketplace } = navigation;
  const settingsBusy = saving || connectionBusy || providerSwitching;
  const apiDisabled = settingsBusy || Boolean(history.runningId);

  const targetSession = projectSessions.find(item => item.id === sessionAction?.id);

  function openSessionDialog(action: 'rename' | 'delete', id: string) {
    document.getElementById(`actions-${id}`)?.hidePopover();
    history.clearError();
    setSessionAction({ action, id, cloud: cloud.linked(projectSessions.find(s => s.id === id)) });
  }

  useEffect(() => {
    void window.amadeus.getVersion().then(
      (version) => setVersionLabel(`Версия ${version}`),
      () => setVersionLabel('Версия недоступна'),
    );
  }, []);

  useEffect(() => window.amadeus.onNativeDialog(setNativeDialogOpen), []);

  const theme = useAppearance(state, activeOwner);
  const { appearance, effectiveMaterial, macVibrancyAvailable, systemBackgroundAvailable, appearanceStyle } = theme;
  const layout = useWorkspaceLayout(appearance.interfaceStyle);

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
        <Sidebar
          layout={layout} data={data} history={history} project={project} session={session}
          projectSessions={projectSessions} archived={archived} cloudOwner={cloudOwner} cloud={cloud} transfer={transfer}
          linkedChats={links && links.owner === cloudOwner && links.id === binding ? links.chats : undefined}
          reloadCloud={reloadCloud}
          setProjectAction={setProjectAction} compare={compare} openSessionDialog={openSessionDialog}
          sessionDialogOpen={!!sessionAction} openAccount={() => setAccountView('profile')} accountUser={accountUser}
          loadFailed={loadFailed} settingsDisabled={!settings && !loadFailed} openSettings={openSettings} versionLabel={versionLabel}
        />
        <Workspace workspaceRef={layout.workspaceRef} messageInput={messageInput} attachments={attachments}
          session={!!session} empty={!session?.turns.length}>
          {wallpaper.layer}
          <WorkspaceHeader teams={settings && <TeamPicker key={JSON.stringify([settings.teams, settings.activeTeam])}
            settings={settings} connections={connections} disabled={apiDisabled || !!history.runningId} save={saveSettings} />} layout={layout} session={session} project={project} history={history}
            agent={mode === 'agent'} billing={!!activeProfile?.billing} activeOwner={activeOwner} providerId={providerId} />
          <SessionFeed user={accountUser} systemName={systemName} key={session?.id} session={session} stream={history.stream}
            onRollback={!session || rollbackBusy ? undefined : (runId, side, count) => setRollback({
              action: 'rollback', id: session.id, last: session.turns.at(-1)!.runId,
              runId, side, count, remote: cloud.linked(session),
            })}
            ready={Boolean(data)} pendingEdit={history.pendingEdit} editOutcome={history.editOutcome}
            onEditDecision={history.decideEdit} onDownloadAttachment={downloadForOwner} />
          <Composer
            composerDockRef={layout.composerDockRef} messageInput={messageInput} history={history}
            attachments={attachments} drafts={drafts} dictation={dictation} draft={draft} project={project} session={session}
            activeOwner={activeOwner} smartOwner={smartOwner} openMemory={id => setProjectAction({ id, action: 'memory' })}
            mode={mode} connections={connections} selectProvider={api.selectProvider} providerError={api.providerError} activeProfile={activeProfile} providerSwitching={providerSwitching} model={model}
            skills={skills}
            openSkillsMarketplace={openSkillsMarketplace} searchSettings={searchSettings} settings={settings}
            apiDisabled={apiDisabled} saveSettings={saveSettings}
          />
        </Workspace>
      </div>
      <div className="dialog-layer" ref={setDialogLayer} />

      {compared && comparedHead && <CompareChat key={comparedHead.owner + compared.id} owner={comparedHead.owner} id={comparedHead.id} local={compared} close={() => { compare(undefined); cloud.reload(); }} open={history.openCopy} />}
      {actionProject?.path && projectAction && <ProjectDialog sessions={data?.sessions ?? []} destination={{providerId, modelId, target: backgroundId || modelId, name: activeProfile?.name ?? providerId}} key={actionProject.id + activeOwner} owner={activeOwner} catalog={cloud.catalog}
        links={(data?.sessions ?? []).filter(s => s.projectId === actionProject.id).flatMap(s => {
          const head = cloud.linked(s);
          return head ? [{ id: head.id, title: s.title }] : [];
        })} project={actionProject} action={projectAction.action}
        busy={history.busy} error={history.error} save={history.changeProject} close={() => setProjectAction(undefined)} />}
      {rollback && <Dialog id="rollback-dialog" labelledBy="rollback-title" open onCancel={() => setRollback(undefined)}>
        <div className="session-dialog-form">
          <h2 id="rollback-title">Откатить обсуждение?</h2>
          <p>Выбранное сообщение останется. Последующих сообщений будет удалено: {rollback.count}.
            {rollback.remote ? ' Откат затронет аккаунт и синхронизированные устройства.' : ' Откат только на этом устройстве.'}</p>
          <p>Выполненные команды и изменения файлов не отменяются. Расходы и общая память сохранятся.</p>
          <div className="appearance-actions">
            <button onClick={() => setRollback(undefined)}>Отмена</button>
            <button className="accent-button" disabled={rollbackBusy || rollback.id !== session?.id} onClick={async () => {
              setRollback(undefined);
              await history.rollback(rollback);
              reloadCloud();
            }}>Откатить</button>
          </div>
        </div>
      </Dialog>}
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

      <SettingsDialog state={state} navigation={navigation} theme={theme} wallpaper={wallpaper}
        api={api} owner={account?.sync?.owner} skills={skills} dictation={dictation} history={history}
        settingsBusy={settingsBusy} apiDisabled={apiDisabled} versionLabel={versionLabel} />
      </DialogLayer.Provider>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) {
  throw new Error('Не найден корневой элемент Amadeus');
}

createRoot(root).render(<App />);
