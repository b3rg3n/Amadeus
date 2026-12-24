import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Dialog } from '../dialog';

type Snapshot = { path: string; before: string; after: string };

export function VersionDiff({ path, before, after, children }: Snapshot & { children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const [plain, setPlain] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (plain || failed) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    const fail = () => { if (!cancelled) setFailed(true); };
    import('./monaco').then(({ openDiff }) => {
      if (!cancelled && host.current) dispose = openDiff(host.current, path, before, after, fail);
    }).catch(fail);
    return () => { cancelled = true; dispose?.(); };
  }, [path, before, after, plain, failed]);
  return <div className="diff-block">
    {failed && <span role="status">Показана текстовая версия сравнения.</span>}
    {plain || failed ? children : <div ref={host} className="scratch-host diff-host" />}
    {!failed && <button type="button" onClick={() => setPlain(!plain)}>{plain ? 'Показать сравнение' : 'Показать текст'}</button>}
  </div>;
}

export function DiskComparison({ projectId, path, getBuffer }: {
  projectId: string; path: string; getBuffer(): string;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function compare() {
    setBusy(true);
    setError(false);
    try {
      const after = getBuffer();
      const disk = await window.amadeus.openDocument({ projectId, path });
      setSnapshot({ path, before: disk.text, after });
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <>
    <button disabled={busy} onClick={() => void compare()}>Сравнить с диском</button>{' '}
    {error && <span role="alert">Не удалось прочитать файл с диска. </span>}
    {snapshot && <Dialog id="disk-diff" labelledBy="disk-diff-title" open onCancel={() => setSnapshot(undefined)}>
      <strong id="disk-diff-title">{path} · На диске → Ваш буфер</strong>
      <VersionDiff {...snapshot}>
        На диске<pre>{snapshot.before}</pre>Ваш буфер<pre>{snapshot.after}</pre>
      </VersionDiff>
      <button onClick={() => setSnapshot(undefined)}>Закрыть</button>
    </Dialog>}
  </>;
}
