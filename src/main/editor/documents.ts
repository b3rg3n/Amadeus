import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { ProjectTools } from '../project-tools';
import { directoryRequest, documentRequest, type DirectoryPage, type EditorDocument } from '../../shared/editor';

export function editorService(active: () => { id: string; path: string | null } | undefined) {
  async function run<T>(id: string, work: (tools: ProjectTools) => Promise<T>) {
    const project = active();
    if (!project?.path || project.id !== id) throw new Error('Проект не активен');
    try {
      const result = await work(new ProjectTools(project.path));
      const current = active();
      if (current?.id !== id || current.path !== project.path) throw new Error('Проект изменился');
      return result;
    } catch (error) {
      if (error instanceof TypeError) throw new Error('Нужен текст в кодировке UTF-8');
      if (error instanceof Error && 'code' in error) throw new Error('Файл или папка недоступны. Обновите дерево.');
      throw error;
    }
  }
  return {
    async listDirectory(input: unknown): Promise<DirectoryPage> {
      const { projectId, path, cursor = 0 } = directoryRequest.parse(input);
      return run(projectId, async tools => {
        const { target, info } = await tools.resolve(path);
        if (!info.isDirectory()) throw new Error('Выберите папку');
        const children = await readdir(target, { withFileTypes: true });
        const checked = await tools.resolve(path);
        if (info.dev !== checked.info.dev || info.ino !== checked.info.ino) throw new Error('Папка изменилась');
        const entries = children.filter(item => (item.isDirectory() || item.isFile()) && ProjectTools.allowedEntry(item.name))
          .map(item => ({ name: item.name, directory: item.isDirectory() }))
          .sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
        const end = cursor + 100;
        return { entries: entries.slice(cursor, end), next: end < entries.length ? end : undefined };
      });
    },
    async openDocument(input: unknown): Promise<EditorDocument> {
      const { projectId, path } = documentRequest.parse(input);
      return run<EditorDocument>(projectId, async tools => {
        const raw = await tools.editorText(path);
        const endings = new Set<string>();
        for (const match of raw.matchAll(/\r\n|\r|\n/g)) {
          endings.add(match[0]);
          if (endings.size > 1) break;
        }
        return { projectId, path: path.replaceAll('\\', '/'), text: raw.replace(/^\ufeff/, ''), bom: raw.startsWith('\ufeff'),
          version: createHash('sha256').update(raw).digest('hex'),
          eol: endings.size > 1 ? 'mixed' : endings.has('\r\n') ? 'CRLF' : endings.has('\n') ? 'LF' : endings.size ? 'CR' : 'none' };
      });
    },
  };
}
