import { ExpenseReport, ExpenseSync } from './expense-report';
import { useEffect, useState } from 'react';
import type { Generation, GenerationsResult } from '../../shared/generations';

const periods = [1, 7, 30, 90];
const day = 24 * 60 * 60 * 1000;
const timestamp = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
const tokens = new Intl.NumberFormat('ru-RU');
type Props = { owner?: string; provider: string; revision: number; currency: string };
const unavailable: GenerationsResult = { ok: false, reason: 'unavailable' };

function format(value: number | undefined, formatter: Intl.NumberFormat) {
  return value === undefined ? 'Нет данных' : formatter.format(value);
}

export function mergeEntries(previous: Generation[], incoming: Generation[]): Generation[] {
  const byId = new Map(previous.map((entry) => [entry.id, entry]));
  for (const entry of incoming) if (!byId.has(entry.id) || byId.get(entry.id)?.cost == null) byId.set(entry.id, entry);
  return [...byId.values()];
}

function HistoryPages({ owner, provider, days, revision, currency }: Props & { days: number }) {
  const money = new Intl.NumberFormat('ru-RU', { style: 'currency', currency, maximumFractionDigits: 20 });
  const [range] = useState(() => {
    const end = Date.now();
    return { dateFrom: new Date(end - days * day).toISOString(), dateTo: new Date(end).toISOString() };
  });
  const [model, choose] = useState('');
  const [page, setPage] = useState(1);
  const [entries, setEntries] = useState<Generation[]>([]);
  const [result, setResult] = useState<GenerationsResult>();
  const [retry, setRetry] = useState(0);

  const shown = entries.filter(row => !model || row.model === model);
  useEffect(() => {
    let ignore = false;
    void window.amadeus.listBillingHistory(revision, { ...range, page }).catch(() => unavailable).then((next) => {
      if (ignore) return;
      if (next.ok) setEntries((previous) => mergeEntries(previous, next.entries));
      setResult(next);
    });
    return () => { ignore = true; };
  }, [range, page, retry, revision]);

  return (
    <>
      {owner && <ExpenseSync {...{owner,provider,currency,range,entries}} merge={rows => setEntries(old => mergeEntries(old, rows).sort((a,b) => Date.parse(b.createdAt)-Date.parse(a.createdAt)))} />}
      {!!entries.length && <><label>Модель <select value={model} onChange={e => choose(e.target.value)}><option value="">Все модели</option>
        {[...new Set(entries.map(x => x.model))].sort().map(name => <option key={name}>{name}</option>)}</select></label>
        <ExpenseReport rows={shown} money={money} /></>}
      {entries.length > 0 && <div className="billing-history-table" tabIndex={0} role="region" aria-label="Таблица списаний">
        <table>
          <thead><tr>
            <th scope="col">Дата</th><th scope="col">Модель</th><th scope="col">Вход</th>
            <th scope="col">Выход</th><th scope="col">Всего</th><th scope="col">Списано</th>
          </tr></thead>
          <tbody>
            {shown.map((entry) => <tr key={entry.id}>
              <td><time dateTime={entry.createdAt}>{timestamp.format(new Date(entry.createdAt))}</time></td>
              <td>{entry.model}</td>
              <td>{format(entry.inputTokens, tokens)}</td><td>{format(entry.outputTokens, tokens)}</td>
              <td>{format(entry.totalTokens, tokens)}</td><td>{format(entry.cost, money)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>}
      {!result && <p role="status">Загрузка списаний…</p>}
      {result?.ok && !entries.length && <p role="status">За этот период списаний нет.</p>}
      {result?.ok && result.hasMore && <button type="button" onClick={() => {
        setResult(undefined);
        setPage(page + 1);
      }}>Показать ещё</button>}
      {result && !result.ok && (result.reason === 'no-key' ? <p role="status">Добавьте API-ключ, чтобы увидеть списания.</p> : <>
        <p role="alert">Не удалось загрузить списания.</p>
        <button type="button" onClick={() => { setResult(undefined); setRetry(retry + 1); }}>Повторить загрузку</button>
      </>)}
    </>
  );
}

export function BillingHistory(props: Props) {
  const [days, setDays] = useState(periods[0]);
  return (
    <section className="billing-history" aria-labelledby="billing-history-title">
      <h3 id="billing-history-title">История списаний</h3>
      <p>Запросы по подключённому ключу во всех приложениях и сессиях. Вход, выход и всего — в токенах.</p>
      <label>Период <select value={days} onChange={(event) => setDays(Number(event.currentTarget.value))}>
        {periods.map((period) => <option key={period} value={period}>{period === 1 ? 'За 24 часа' : `За ${period} дней`}</option>)}
      </select></label>
      <HistoryPages {...props} key={days} days={days} />
    </section>
  );
}
