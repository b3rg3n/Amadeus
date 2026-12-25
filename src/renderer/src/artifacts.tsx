import { useEffect, useState } from 'react';
import { type Listing, type Book, type Bundle } from '../../shared/artifacts';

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
    panel: sessionId && target?.scope === scope && <Library key={scope} sessionId={sessionId} owner={owner} rows={rows}
      error={target.error || (error ? 'Не удалось загрузить список.' : '')}
      update={books => update({ scope, rows: books })} close={() => show(undefined)} />,
  };
}

function Library({ sessionId, owner, rows, error, update, close }: {
  sessionId: string; owner?: string; rows: Book[]; error: string; update: (books: Book[]) => void; close: () => void;
}) {
  const scope = { sessionId, owner };
  const [list, remote] = useState<Listing[]>();
  const [offset, page] = useState(0);
  const [message, status] = useState('');
  const [busy, lock] = useState(false);
  async function run(task: () => Promise<void>) {
    lock(true); status('');
    try { await task(); } catch { status('Не удалось выполнить действие. Проверь версию, размер и доступ к аккаунту.'); }
    finally { lock(false); }
  }
  const fetchList = (offset: number) => run(async () => {
    remote((await window.amadeus.artifact({ ...scope, op: 'cloud', offset })).list); page(offset);
  });
  const launch = (value: Bundle) => run(async () => {
    await window.amadeus.artifact({ ...scope, op: 'preview', value });
  });
  return <aside className="artifact-studio" aria-label="Артефакты сессии">
    <header><strong>◇ Артефакты сессии</strong><button onClick={close}>Закрыть</button></header>
    <fieldset disabled={busy}>
      <small role="status">{busy ? 'Подожди…' : message || error}</small>
      {!rows.length && !error && <p>Здесь появятся артефакты из этой переписки. Попроси модель, например: «Создай артефакт — интерактивный калькулятор».</p>}
      {rows.map(book => {
        const value = (book.draft ?? book.versions[0]).value;
        return <section key={book.id}>
          <button className="artifact-card" onClick={() => launch(value)}>◇ {value.name} · Открыть ↗</button>
          <div>{book.draft && <button onClick={() => run(async () => {
            const { books } = await window.amadeus.artifact({ ...scope, op: 'save', id: book.id, revision: book.revision, value });
            update(books!); status('Версия сохранена на устройстве');
          })}>Сохранить версию</button>}
          {owner && <button onClick={() => window.confirm('Сохранить приватный снимок артефакта в аккаунте?') && run(async () => {
            await window.amadeus.artifact({ ...scope, op: 'upload', value }); remote(undefined); status('Снимок сохранён в аккаунте');
          })}>В аккаунт…</button>}</div>
          {!!book.versions.length && <details><summary>Сохранённые версии · {book.versions.length}</summary>
            {book.versions.map(v => <button key={v.date} onClick={() => launch(v.value)}>Открыть · {new Date(v.date).toLocaleString()}</button>)}
          </details>}
        </section>;
      })}
      <small>Не вводи пароли и ключи в артефакты.</small>
      {owner && <><button onClick={() => fetchList(0)}>Снимки аккаунта</button>
      {list && <><small>Импорт создаёт локальную копию в текущей сессии.</small>
        {list.map(item => <button key={item.id} onClick={() => window.confirm('Импортировать в эту сессию? Модель сможет читать исходники через инструмент artifact.') && run(async () => {
          const { books } = await window.amadeus.artifact({ ...scope, op: 'import', id: item.id });
          update(books!);  remote(undefined);
        })}>Импорт · {item.name} · {item.id.slice(0, 8)}</button>)}
        {!list.length && 'Снимков нет'}<div><button disabled={!offset} onClick={() => fetchList(offset - 50)}>Назад</button>
        <button disabled={list.length < 50} onClick={() => fetchList(offset + 50)}>Далее</button></div></>}
      </>}
    </fieldset>
  </aside>;
}
