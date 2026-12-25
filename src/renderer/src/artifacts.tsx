import { Library } from './artifact-library';
import { useEffect, useState } from 'react';
import { type Book, type Bundle } from '../../shared/artifacts';

export function useArtifacts(sessionId: string | undefined, owner: string | undefined, running?: string | null) {
  const scope = `${owner}:${sessionId}`;
  const [cache, update] = useState<{ scope: string; rows: Book[] }>();
  const rows = cache?.scope === scope ? cache.rows : [];
  const [target, show] = useState<{ scope: string; error?: string }>();
  const [error, fail] = useState(false);
  useEffect(() => {
    let live = true;
    fail(false);
    show(prev => prev?.scope === scope ? prev : undefined);
    if (sessionId) void window.amadeus.artifact({ sessionId, owner, op: 'list' }).then(({ books }) => {
      if (live && books) update({ scope, rows: books });
    }).catch(() => { if (live) fail(true); });
    return () => { live = false; };
  }, [sessionId, owner, running, scope]);
  async function launch(value: Bundle) {
    if (!sessionId) return;
    try { await window.amadeus.artifact({ sessionId, owner, op: 'preview', value }); }
    catch { show({ scope, error: 'Не удалось открыть артефакт. Попробуй снова.' }); }
  }
  return {
    button: <button type="button" disabled={!sessionId} onClick={() => show({ scope })}>◇ Артефакты · {error ? 'ошибка' : rows.length}</button>,
    cards: (runId: string) => rows.map(b => {
      const result = b.draft?.runId === runId ? b.draft : b.versions.find(v => v.runId === runId);
      if (!result) return null;
      return <button type="button" key={b.id} className="artifact-card" title="Запустить в отдельном окне Amadeus"
        onClick={() => void launch(result.value)}>◇ {result.value.name} · Открыть ↗</button>;
    }),
    panel: sessionId && target?.scope === scope && <Library running={running} key={scope} sessionId={sessionId} owner={owner} rows={rows}
      error={target.error || (error ? 'Не удалось загрузить список.' : '')}
      update={books => update({ scope, rows: books })} close={() => show(undefined)} />,
  };
}
