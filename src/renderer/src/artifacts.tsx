import { useEffect, useState } from 'react';
import { initial, bundle, sourcePath, type Listing, type Book, type Bundle } from '../../shared/artifacts';

export function useArtifacts(sessionId: string | undefined, owner: string | undefined, running?: string | null) {
  const scope = `${owner}:${sessionId}`;
  const [cache, update] = useState<{ scope: string; rows: Book[] }>();
  const rows = cache?.scope === scope ? cache.rows : [];
  const [target, show] = useState<{ scope: string; id?: string }>();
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
  const open = (id?: string) => show({ scope, id });
  return {
    button: <button type="button" disabled={!sessionId} onClick={() => open()}>◇ Артефакты · {error ? 'ошибка' : rows.length}</button>,
    cards: (runId: string) => rows.filter(b => b.draft?.runId === runId || b.versions.some(v => v.runId === runId)).map(b => {
      const value = (b.draft ?? b.versions[0]).value;
      return <button key={b.id} className="artifact-card" onClick={() => open(b.id)}>◇ {value.name} · {value.files.length} файл(ов) · {b.draft ? 'Черновик' : 'Открыть'}</button>;
    }),
    panel: sessionId && target?.scope === scope && <Studio key={scope + target.id} sessionId={sessionId} owner={owner} rows={rows}
      selected={target.id} update={books => update({ scope, rows: books })} close={() => show(undefined)} />,
  };
}

function Studio({ sessionId, owner, rows, selected, update, close }: {
  sessionId: string; owner?: string; rows: Book[]; selected?: string; update: (books: Book[]) => void; close: () => void;
}) {
  const scope = { sessionId, owner };
  const [base, select] = useState<Book | undefined>(rows.find(b => b.id === selected) ?? rows[0]);
  const [value, set] = useState<Bundle>((base?.draft ?? base?.versions[0])?.value ?? initial);
  const [path, choose] = useState('index.html');
  const [extra, filename] = useState('');
  const [list, remote] = useState<Listing[]>();
  const [offset, page] = useState(0);
  const [message, status] = useState('');
  const [busy, lock] = useState(false);
  const [dirty, mark] = useState(false);
  const discard = () => !dirty || window.confirm('Отменить несохранённые правки?');
  function load(b?: Book) {
    select(b); set((b?.draft ?? b?.versions[0])?.value ?? initial); choose('index.html'); mark(false); status('');
  }
  function edit(next: Bundle) { set(next); mark(true); status('Изменения не сохранены'); }
  async function run(task: () => Promise<void>) {
    lock(true); status('');
    try { await task(); } catch { status('Не удалось выполнить действие. Проверь версию, размер и доступ к аккаунту.'); }
    finally { lock(false); }
  }
  const fetchList = (offset: number) => run(async () => {
    remote((await window.amadeus.artifact({ ...scope, op: 'cloud', offset })).list); page(offset);
  });
  const valid = bundle.safeParse(value).success;
  const file = value.files.find(f => f.path === path)!;
  const stale = base && rows.find(b => b.id === base.id)?.revision !== base.revision;
  return <aside className="artifact-studio" aria-label="Артефакты сессии">
    <header><strong>◇ Артефакты сессии</strong><button disabled={busy} onClick={() => discard() && close()}>Закрыть</button></header>
    <fieldset disabled={busy}>
      <select aria-label="Артефакт" value={base?.id ?? ''} onChange={e => discard() && load(rows.find(b => b.id === e.target.value))}>
        <option value="">+ Новый артефакт</option>
        {rows.map(b => <option key={b.id} value={b.id}>{(b.draft ?? b.versions[0]).value.name}{b.draft && ' · черновик'}</option>)}
      </select>
      <input aria-label="Название" value={value.name} maxLength={120} onChange={e => edit({ ...value, name: e.target.value })} />
      <div>{value.files.map(f => <button key={f.path} aria-pressed={path === f.path} onClick={() => choose(f.path)}>{f.path}</button>)}</div>
      <div><input placeholder="utils.js" value={extra} onChange={e => filename(e.target.value)} />
        <button disabled={!sourcePath.safeParse(extra).success || value.files.length >= 32 || value.files.some(f => f.path.toLowerCase() === extra.toLowerCase())}
          onClick={() => { edit({ ...value, files: [...value.files, { path: extra, content: '' }] }); choose(extra); filename(''); }}>+ Файл</button>
        {path !== 'index.html' && <button onClick={() => { edit({ ...value, files: value.files.filter(f => f !== file) }); choose('index.html'); }}>Убрать файл</button>}</div>
      <textarea key={path} aria-label={path} spellCheck={false} value={file.content} onChange={e => edit({ ...value, files: value.files.map(f => f === file ? { ...f, content: e.target.value } : f) })} />
      {!valid && <small>Проверь название и размер (до 250 000 символов).</small>}
      {stale && <button onClick={() => discard() && load(rows.find(b => b.id === base.id))}>Есть новая редакция · загрузить</button>}
      <div><button disabled={!valid} onClick={() => run(async () => { await window.amadeus.artifact({ ...scope, op: 'preview', value }); })}>▶ Запустить JS в окне</button>
        <button disabled={!valid || stale} onClick={() => run(async () => {
          const { books, id } = await window.amadeus.artifact({ ...scope, op: 'save', id: base?.id, revision: base?.revision, value });
          update(books!); load(books!.find(b => b.id === id)); status('Версия сохранена');
        })}>Сохранить версию</button></div>
      <small role="status">{busy ? 'Подожди…' : message}</small>
      <small>Не вводи секреты в предпросмотр. Модель в этой сессии может читать сохранённые исходники.</small>
      <details><summary>История · до 20 локальных версий</summary>
        {base?.versions.map(v => <button key={v.date} onClick={() => { if (discard()) { edit(v.value); choose('index.html'); } }}>В редактор · {new Date(v.date).toLocaleString()}</button>)}
      </details>
      {owner && <><div><button disabled={!valid} onClick={() => window.confirm('Сохранить все файлы редактора отдельным приватным снимком в аккаунте?') && run(async () => {
        await window.amadeus.artifact({ ...scope, op: 'upload', value }); remote(undefined); status('Снимок сохранён в аккаунте');
      })}>В аккаунт…</button><button onClick={() => fetchList(0)}>Снимки аккаунта</button></div>
      {list && <><small>Импорт создаёт локальную копию в текущей сессии.</small>
        {list.map(item => <button key={item.id} onClick={() => discard() && window.confirm('Импортировать в эту сессию? Модель сможет читать исходники через инструмент artifact.') && run(async () => {
          const { books, id } = await window.amadeus.artifact({ ...scope, op: 'import', id: item.id });
          update(books!); load(books!.find(b => b.id === id)); remote(undefined);
        })}>Импорт · {item.name} · {item.id.slice(0, 8)}</button>)}
        {!list.length && 'Снимков нет'}<div><button disabled={!offset} onClick={() => fetchList(offset - 50)}>Назад</button>
        <button disabled={list.length < 50} onClick={() => fetchList(offset + 50)}>Далее</button></div></>}
      </>}
    </fieldset>
  </aside>;
}
