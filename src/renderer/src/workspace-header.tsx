import { GitPanel } from './git-panel';
import { Billing } from './billing';
import { SubagentsIndicator } from './subagents-indicator';
import type { Project, Session } from '../../shared/workspace';
import type { useWorkspace } from './use-workspace';
import type { useWorkspaceLayout } from './use-workspace-layout';

interface WorkspaceHeaderProps {
  teams?: React.ReactNode;
  layout: ReturnType<typeof useWorkspaceLayout>;
  session?: Session;
  project?: Project;
  history: ReturnType<typeof useWorkspace>;
  agent: boolean;
  billing: boolean;
  activeOwner?: string;
  providerId: string;
}

export function WorkspaceHeader({ teams, layout, session, project, history, agent, billing, activeOwner, providerId }: WorkspaceHeaderProps) {
  const { headerRef, visibleSidebar, toggleSidebar } = layout;
  return (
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
        <SubagentsIndicator sessionId={session?.id} teams={teams} items={session && history.subagentsSessionId === session.id ? history.subagents : []} />
        {project?.path && <GitPanel key={project.id} id={project.id} commit={agent} locked={history.busy || !!history.runningId} />}
        {billing && <Billing owner={activeOwner} key={`${providerId}:${activeOwner}`} providerId={providerId} />}
      </div>
    </header>
  );
}
