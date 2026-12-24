import { useEffect, useRef, useState } from 'react';
import type { DirectoryPage, EditorDocument } from '../../../shared/editor';

function message(error: unknown) {
  return error instanceof Error ? error.message.replace(/^.*Error: /, '') : 'Не удалось прочитать файл или папку';
}

type Tree = { projectId: string; selected?: string; open(path: string): void };
function Folder({ path, tree }: { path: string; tree: Tree }) {
  const [page, setPage] = useState<DirectoryPage>({ entries: [] });
  const [expanded, expand] = useState(!path);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [cursor, setCursor] = useState(0);
  const { projectId } = tree;
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!expanded) return;
    return window.amadeus.onDocumentsChanged((id, paths, agent) => {
      if (!agent || id !== projectId) return;
      const prefix = path ? path.toLowerCase() + '/' : '';
      if (paths.some(p => p.replaceAll('\\', '/').toLowerCase().startsWith(prefix))) {
        setCursor(0);
        refresh(n => n + 1);
      }
    });
  }, [expanded, path, projectId]);
  useEffect(() => {
    if (!expanded) return;
    let stale = false;
    setLoading(true); setError('');
    window.amadeus.listDirectory({ projectId, path, cursor }).then(result => {
      if (stale) return;
      setPage(previous => {
        if (!cursor) return result;
        const seen = new Set(previous.entries.map(entry => entry.name));
        return { ...result, entries: [...previous.entries, ...result.entries.filter(entry => !seen.has(entry.name))] };
      });
    }).catch(e => { if (!stale) setError(message(e)); })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  }, [projectId, path, expanded, cursor, revision]);
  return <>
    {path && <button title={path} aria-expanded={expanded} onClick={() => {
      setCursor(0); expand(!expanded);
    }}>{expanded ? '▾' : '▸'} {path.split('/').pop()}</button>}
    {expanded && <div className={path ? 'tree-branch' : undefined}>
      {page.entries.map(entry => {
        const child = path ? `${path}/${entry.name}` : entry.name;
        return entry.directory ? <Folder key={child} path={child} tree={tree} /> :
          <button key={child} className="tree-file" title={child} aria-current={tree.selected === child}
            onClick={() => tree.open(child)}>{entry.name}</button>;
      })}
      {loading ? <small>Загрузка…</small> : error ? <small role="alert">{error}</small> :
        page.next !== undefined ? <button onClick={() => setCursor(page.next!)}>Ещё…</button> :
          !page.entries.length && <small>Нет доступных файлов</small>}
    </div>}
  </>;
}

export function FileExplorer({ projectId, selected, onOpen }: {
  projectId: string; selected?: string; onOpen(doc: EditorDocument): void;
}) {
  const [revision, refresh] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  async function open(path: string) {
    const id = ++request.current;
    setError(''); setBusy(true);
    try {
      const doc = await window.amadeus.openDocument({ projectId, path });
      if (id === request.current) onOpen(doc);
    } catch (e) { if (id === request.current) setError(message(e)); }
    finally { if (id === request.current) setBusy(false); }
  }
  return <section className="file-tree" aria-label="Файлы проекта">
    <header>Файлы {busy && '…'}<button title="Обновить дерево" aria-label="Обновить дерево" onClick={() => {
      request.current++; setBusy(false); setError(''); refresh(n => n + 1);
    }}>↻</button></header>
    {error && <small role="alert">{error}</small>}
    <Folder key={revision} path="" tree={{ projectId, selected, open }} />
  </section>;
}
