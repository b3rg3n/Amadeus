import { useState } from 'react';
import type { Generation } from '../../shared/generations';

export function report(rows: Generation[]) {
  let missing = 0, sum = 0, input = 0, output = 0;
  const daily = new Map<string, number>();
  for (const row of rows) {
    input += row.inputTokens ?? 0;
    output += row.outputTokens ?? 0;
    if (row.cost == null) { missing++; continue; }
    const key = new Date(row.createdAt).toLocaleDateString('ru-RU');
    daily.set(key, (daily.get(key) ?? 0) + row.cost);
    sum += row.cost;
  }
  return { missing, sum, input, output, daily };
}

export function ExpenseReport({ rows, money }: { rows: Generation[]; money: Intl.NumberFormat }) {
  const { missing, sum, input, output, daily } = report(rows);
  const max = Math.max(0.000001, ...Array.from(daily.values(), Math.abs));
  return <section className="expense-report">
    <small>По загруженным операциям · {rows.length}</small>
    <strong>{missing === rows.length ? 'Нет данных о стоимости' : money.format(sum)}</strong>
    <small>Известные токены: вход {input.toLocaleString('ru-RU')} · выход {output.toLocaleString('ru-RU')}{missing ? ` · без цены: ${missing}` : ''}</small>
    <div style={{maxHeight: 145, overflow: 'auto'}}>{Array.from(daily, ([date, cost]) => <div key={date} className="expense-day">
      <time>{date}</time><span><i style={{width: `${100*Math.abs(cost)/max}%`}} /></span><b>{money.format(cost)}</b>
    </div>)}</div>
  </section>;
}

export function ExpenseSync({ owner, provider, currency, range, entries, merge }: {
  owner: string; provider: string; currency: string; range: { dateFrom: string; dateTo: string };
  entries: Generation[]; merge: (rows: Generation[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [status, setStatus] = useState('');
  async function sync(upload: boolean) {
    setBusy(true); setConfirm(false);
    try {
      for (let offset = 0; ; offset += 100) {
        setStatus(`${upload ? 'Отправка' : 'Загрузка'} · ${offset}`);
        const response = await window.amadeus.account({ action:'data', owner, request: {
          op:'expenses', owner, provider, currency, ...range, offset,
          entries: upload ? entries.slice(offset, offset+100) : undefined,
        }});
        const rows = response.data?.expenses;
        if (!rows) throw new Error();
        if (!upload) merge(rows);
        if (upload ? offset+100 >= entries.length : rows.length < 100) break;
      }
      setStatus(upload ? 'Операции сохранены в аккаунте' : 'Данные аккаунта объединены по ID');
    } catch { setStatus('Синхронизация не завершена. Можно повторить.'); }
    finally { setBusy(false); }
  }
  return <div className="appearance-actions">
    <button disabled={busy} onClick={() => void sync(false)}>Загрузить из аккаунта</button>
    {!!entries.length && <button disabled={busy} onClick={() => setConfirm(!confirm)}>{confirm ? 'Отмена' : 'Сохранить в аккаунт…'}</button>}
    {confirm && <div>Передать все загруженные операции по ключу, включая другие приложения и модели, независимо от фильтра? Только ID, даты, провайдер, модели, токены и суммы. <button onClick={() => void sync(true)}>Отправить ({entries.length})</button></div>}
    <small role="status">{status}</small>
  </div>;
}
