import type { WorkspaceStore } from './workspace-store';
import { commitProject, pushCommit } from './commit';
import { repositories, repositoryPath } from './repositories';
import { gitInfo, getRuns, switchBranch } from './git-ci';
import type { Handle } from './trusted-ipc';

export function registerGitIpc(
  handle: Handle, workspace: WorkspaceStore,
  enqueueWrite: <T>(task: () => Promise<T>) => Promise<T>,
) {
  let committing = false;
  function gitPath(id: unknown) {
    const project = workspace.selectedProject;
    if (!project?.path || project.id !== id) throw new Error('Выбран другой проект.');
    return project.path;
  }
  handle('git:repositories', (id) => {
    return repositories(gitPath(id));
  });
  const repoPath = (id: unknown, repo: unknown) => repositoryPath(gitPath(id), repo);
  handle('git:info', (id, repo) => {
    return gitInfo(repoPath(id, repo));
  });
  handle('git:runs', (id, repo, branch) => {
    return getRuns(repoPath(id, repo), branch);
  });
  handle('git:switch', async (id, repo, branch) => {
    if (committing) throw new Error('Git уже занят.');
    const cwd = repoPath(id, repo);
    committing = true;
    try {
      return await enqueueWrite(() => switchBranch(cwd, branch, () => repoPath(id, repo) === cwd));
    } finally { committing = false; }
  });
  handle('git:commit', async (id, repo, title, push) => {
    if (committing) throw new Error('Git is already busy');
    committing = true;
    try {
      const active = () => ({ path: repoPath(id, repo), id: workspace.selectedProject!.id });
      const cwd = await enqueueWrite(() => commitProject(active, id, title));
      if (push === true) await pushCommit(active, id, cwd);
    } finally { committing = false; }
  });
}
