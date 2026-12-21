import type { Project } from '../shared/workspace';

export class ProjectConsent {
  private readonly approved = new Set<string>();

  constructor(private readonly confirm: (project: Project, providerName: string, baseURL: string) => Promise<boolean>) {}

  async authorize(project: Project, provider: { id: string; name: string; baseURL: string }): Promise<boolean> {
    if (!project.path) return false;
    const scope = JSON.stringify([project.id, project.path, provider.id, provider.baseURL]);
    if (this.approved.has(scope)) return true;
    if (!await this.confirm(project, provider.name, provider.baseURL)) return false;
    this.approved.add(scope);
    return true;
  }
}
