import { useEffect, useState } from 'react';
import type { Book, Listing } from '../../shared/artifacts';

export function Library({ dedicated, launch, sessionId, owner, rows, error, update, close, running }: {
  dedicated:boolean; launch: (id:string, kind?: 'import' | 'focus', version?: number) => Promise<void>; sessionId: string; owner?: string; rows: Book[]; error: string; update: (books: Book[]) => void; close: () => void; running?: string | null;
}) {
  const scope = { sessionId, owner };
  const [list, remote] = useState<Listing[]>();
  const [offset, page] = useState(0);
  const [message, status] = useState('');
  const [busy, lock] = useState(false);
  const [auto, toggle] = useState<boolean>();
  const [pending, setPending] = useState<string[]>([]);
  const [reload, refresh] = useState(0);
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    async function check() {
      try {
        const result = await window.amadeus.artifact({ sessionId, owner, op: 'list' });
        if (!live) return;
        toggle(result.auto); setPending(result.pending ?? []);
        if (result.books) update(result.books);
        if (result.pending?.length) timer = setTimeout(check, 1500);
      } catch { if (live) status('Не удалось обновить список.'); }
    }
    void check();
    return () => { live = false; clearTimeout(timer); };
  }, [sessionId, owner, running, reload]);
  async function run(task: () => Promise<void>) {
    lock(true); status('');
    try { await task(); } catch { status('Не получилось. Проверь подключение и попробуй ещё раз.'); }
    finally { lock(false); refresh(n => n + 1); }
  }
  const fetchList = (offset: number) => run(async () => {
    remote((await window.amadeus.artifact({ ...scope, op: 'cloud', offset })).list); page(offset);
  });
  return <aside className="artifact-studio" aria-label="Артефакты">
    <header><strong>Артефакты</strong><button aria-label="Закрыть" onClick={close}>×</button></header>
    <fieldset disabled={busy || !!running}>
      {owner && <nav>
        <button aria-pressed={!list} onClick={() => { remote(undefined); status(''); }}>В чате · {rows.length}</button>
        <button aria-pressed={!!list} onClick={() => fetchList(0)}>В аккаунте</button>
      </nav>}
      {owner && <label><input type="checkbox" disabled={auto === undefined} checked={!!auto} onChange={e => {
        const enabled = e.target.checked;
        void run(async () => { toggle((await window.amadeus.artifact({ ...scope, op: 'auto', enabled })).auto); });
      }} /> Автосохранение в аккаунт
        <small>Исходники новых и изменённых работ после успешного ответа во всех чатах.</small>
      </label>}
      {(busy || message || error) && <small role="status">{busy ? 'Подожди…' : message || error}</small>}
      {!list && !rows.length && !error && <p>Попроси модель создать артефакт — например, калькулятор или мини-игру.</p>}
      {!list && rows.map(book => {
        const { value, date } = book.draft ?? book.versions[0];
        const sending = pending.includes(book.id);
        if (!dedicated) return <section key={book.id}>
          <button className="art-open" onClick={()=>run(()=>launch(book.id))}>
            <span>◇</span><div>{value.name}<small>Перейти в чат артефакта</small></div>↗
          </button>
        </section>;
        return <section key={book.id}>
          <button className="art-open" onClick={() => run(async () => { await launch(book.id); })}>
            <span>◇</span><div>{value.name}<small>{sending ? 'Отправка…' : book.snapshot ? 'Снимок отправлен' : 'На устройстве'} · {new Date(date).toLocaleString('ru', {dateStyle:'short',timeStyle:'short'})}</small></div>↗
          </button>
          <div>{book.draft && <button disabled={sending || !!running} onClick={() => run(async () => {
            await window.amadeus.artifact({ ...scope, op: 'save', id: book.id, revision: book.revision, value });
          })}>Сохранить версию</button>}
          {owner && !book.snapshot && !sending && <button disabled={!!running} onClick={() => run(async () => {
            await window.amadeus.artifact({ ...scope, op: 'upload', id:book.id, revision:book.revision });
          })}>В аккаунт ↑</button>}</div>
          {!!book.versions.length && <details><summary>Версии на устройстве · {book.versions.length}</summary>
            {book.versions.map(v => <button key={v.date} onClick={() => run(async () => {
              await launch(book.id, "focus", v.date);
            })}>{new Date(v.date).toLocaleString()} ↗</button>)}
          </details>}
        </section>;
      })}
      {list?.map(item => <section key={item.id}>
        <button className="art-open" onClick={() => run(async () => {
          if (window.confirm('Открыть в отдельном чате артефакта? Модель этого чата сможет читать исходники.')) await launch(item.id, 'import');
        })}><span>◇</span><div>{item.name}<small>Открыть чат снимка</small></div>↗</button>
      </section>)}
      {list && !list.length && <p>На этой странице нет снимков.</p>}
      {list && (!!offset || list.length === 50) && <div><button disabled={!offset} onClick={() => fetchList(offset-50)}>Назад</button> <button disabled={list.length < 50} onClick={() => fetchList(offset+50)}>Далее</button></div>}
      <small>Нажми на название, чтобы открыть рядом с чатом. Не вводи пароли и ключи в артефакты.</small>
    </fieldset>
  </aside>;
}
