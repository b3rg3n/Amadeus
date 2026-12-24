import type { EditorDocument } from '../../../shared/editor';
import { memo, useLayoutEffect, useEffect, useRef, useState } from 'react';
import type { openScratch } from './monaco';

export const EditorPanel = memo(function EditorPanel({ visible, doc, onDocument }: { visible: boolean; doc?: EditorDocument; onDocument(doc?: EditorDocument): void }) {
  const host = useRef<HTMLDivElement>(null);
  const scratch = useRef<ReturnType<typeof openScratch> | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, retry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    import('./monaco').then(({ openScratch }) => {
      if (cancelled || !host.current) return;
      scratch.current = openScratch(host.current);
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
    if (status === 'ready') scratch.current?.show(doc);
  }, [doc, status]);

  return <section hidden={!visible} className="scratch-panel" aria-label="Редактор">
    <div className="scratch-bar">
      {doc ? <>
        <button onClick={() => onDocument()}>← Черновик</button>
        <strong title={doc.path}>{doc.path}</strong>
        <span>Только чтение · UTF-8{doc.bom && ' BOM'}{doc.eol !== 'none' && ` · ${doc.eol === 'mixed' ? 'Смешанные переносы' : doc.eol}`}</span>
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
    <div className="scratch-host" ref={host} />
  </section>;
});
