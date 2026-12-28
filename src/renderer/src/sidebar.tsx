import { useState } from 'react';
import { UpdateButton } from './update-button';
import { Avatar } from './avatar';
import type { AccountState } from '../../shared/account';
import { ChatIndicator, useTransfers } from './chat-transfer';
import { LOCAL_PROJECT_ID } from '../../shared/workspace';
import type { Project, Session, Workspace } from '../../shared/workspace';
import type { useWorkspace } from './use-workspace';
import type { useCloudIndex } from './use-cloud-index';
import type { useWorkspaceLayout } from './use-workspace-layout';

interface SidebarProps {
  layout: ReturnType<typeof useWorkspaceLayout>;
  data?: Workspace;
  history: ReturnType<typeof useWorkspace>;
  project?: Project;
  session?: Session;
  projectSessions: Session[];
  archived: Session[];
  cloudOwner?: string;
  cloud: ReturnType<typeof useCloudIndex>;
  transfer: ReturnType<typeof useTransfers>;
  linkedChats?: string[];
  reloadCloud(): void;
  setProjectAction(value: { id: string; action: 'memory' | 'hide' }): void;
  compare(id: string): void;
  openSessionDialog(action: 'rename' | 'delete', id: string): void;
  sessionDialogOpen: boolean;
  openAccount(): void;
  accountUser: AccountState['user'] | undefined;
  settingsDisabled: boolean;
  loadFailed: boolean;
  openSettings(): void;
  versionLabel: string;
}

export const byDate = (first: Session, second: Session) => second.updatedAt.localeCompare(first.updatedAt);

export function Sidebar({
  layout, data, history, project, session, projectSessions, archived, cloudOwner, cloud, transfer,
  linkedChats, reloadCloud, setProjectAction, compare, openSessionDialog, sessionDialogOpen,
  openAccount, accountUser, loadFailed, settingsDisabled, openSettings, versionLabel
}: SidebarProps) {
  const { visibleSidebar, compactLayout, setCompactSidebar } = layout;
  const [showArchived, setShowArchived] = useState(false);
  return (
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
          onClick={reloadCloud}>
          {cloud.checking ? '↻' : cloud.failed || cloud.error ? '⚠' : cloud.pending ? '↑' : '☁'}
        </button>}
      </div>
      <div className="session-list">
        {!!cloud.pending && <small>В очереди отправки: {cloud.pending}</small>}
        {cloudOwner && cloud.failed && <small role="status">Не удалось обновить список из облака.</small>}
        {cloudOwner && project && cloud.missing.filter(head => project.id === LOCAL_PROJECT_ID ||
          (linkedChats?.includes(head.id))).map(head => (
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
        {history.error && !sessionDialogOpen && <p role="alert">{history.error}</p>}
        {!data && history.error && <button type="button" disabled={history.busy} onClick={() => void history.load()}>Повторить загрузку</button>}
        {!!data?.skippedSessions && <p role="status">Не удалось открыть некоторые файлы сессий.</p>}
        {history.historyError && <p role="alert">Не удалось записать историю на диск.</p>}
      </div>
      <footer className="sidebar-footer">
        <div className="sidebar-footer-row">
          <button type="button" className="profile-button" aria-haspopup="dialog" aria-controls="account-dialog"
            title="Открыть профиль" onClick={openAccount}>
            <Avatar user={accountUser} /><span>{accountUser?.name || 'Аккаунт'}</span>
          </button>
          <button
            type="button"
            className="settings-icon-button"
            aria-label="Настройки"
            title="Настройки"
            disabled={settingsDisabled}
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
  );
}
