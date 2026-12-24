import type { EditorDocument } from '../../../shared/editor';
import { memo, useLayoutEffect, useEffect, useRef, useState } from 'react';
import type { openScratch } from './monaco';
import { DiskComparison } from './version-diff';
import { TerminalDock } from './terminal-dock';

export const EditorPanel = memo(function EditorPanel({ visible, doc: request, onDocument, projectId, controller, onAttach }: { onAttach: ReturnType<typeof openScratch>['attach']; visible: boolean; doc?: EditorDocument; onDocument(doc?: Pick<EditorDocument, 'path'>): void; projectId?: string; controller: { current: ReturnType<typeof openScratch> | null } }) {
  const host = useRef<HTMLDivElement>(null);
  const scratch = controller;
  const [, redraw] = useState(0);
  const docs = controller.current;
  const doc = docs?.active;
  useLayoutEffect(() => { if (docs) docs.attach = onAttach; }, [docs, onAttach]);
  useLayoutEffect(() => { scratch.current?.reset(); }, [projectId]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, retry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    import('./monaco').then(({ openScratch }) => {
      if (cancelled || !host.current) return;
      scratch.current = openScratch(host.current);
      const opened = scratch.current;
      opened.changed = () => {
        redraw(n => n + 1);
        onDocument(opened.active);
      };
      setStatus('ready');
    }).catch(error => {
      if (cancelled) return;
      console.error('Monaco:', error);
      setStatus('failed');
    });
    return () => {
      cancelled = true;
      scratch.current?.dispose();
      scratch.current = null;
    };
  }, [attempt]);

  useLayoutEffect(() => {
    if (status === 'ready' && request?.projectId === projectId && request) scratch.current?.open(request);
  }, [request, status, projectId]);

  return <section hidden={!visible} className="scratch-panel" aria-label="Редактор">
    <div>
    <div className="document-tabs">
      <button aria-pressed={!doc} onClick={() => docs?.select()}>Черновик</button>
      {docs?.tabs.map(tab => <div key={tab.path}>
        <button title={tab.path} aria-pressed={doc === tab} onClick={() => docs.select(tab)}>
          {tab.warning && '⚠ '}{tab.dirty && '● '}{tab.path.split('/').pop()}
        </button>
        <button disabled={docs.busy} aria-label={`Закрыть ${tab.path}`} onClick={() => void docs.close(tab)}>×</button>
      </div>)}
    </div>
    {docs?.selectionError && <div role="alert" className="document-error">{docs.selectionError}</div>}
    {docs?.error && <div role="alert" className="document-error">{docs.error}</div>}
    {docs && doc?.warning && <div role="alert" className="document-error">{doc.warning}{' '}
      {doc.dirty && <DiskComparison key={doc.model.id} path={doc.path} projectId={doc.projectId} getBuffer={() => doc.model.getValue()} />}
      <button disabled={docs.busy} onClick={() => void docs.copy(doc)}>Сохранить копию…</button>
    </div>}
    <div className="scratch-bar">
      {doc ? <>
        <button disabled={!doc.dirty || docs.busy} title="Ctrl+S" onClick={() => void docs.save()}>Сохранить</button>
        <strong title={doc.path}>{doc.path}</strong>
        <span>UTF-8{doc.bom && ' BOM'}{doc.eol !== 'none' && ` · ${doc.eol === 'mixed' ? 'Смешанные переносы' : doc.eol}`}</span>
      </> : <>
      <strong>Черновик</strong>
      <span>Не сохраняется на диск</span></>}
      {status === 'ready' && <>
        <select hidden={!!doc} aria-label="Язык кода" onChange={e => scratch.current?.language(e.target.value)}>
          <option value="typescript">TypeScript</option>
          <option value="csharp">C#</option>
        </select>
        <label><input type="checkbox" defaultChecked onChange={e => scratch.current?.wrap(e.target.checked)} /> Перенос строк</label>
      </>}
      {status === 'loading' && <span role="status">Загрузка редактора…</span>}
      {status === 'failed' && <span role="alert">Не удалось открыть редактор. <button onClick={() => {
        setStatus('loading'); retry(n => n + 1);
      }}>Повторить</button></span>}
    </div>
    </div>
    <div className="scratch-host" ref={host} />
    {projectId && <TerminalDock key={projectId} projectId={projectId} visible={visible} />}
  </section>;
});
