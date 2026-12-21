import { useEffect, useState } from 'react';
import type { BillingMetric, BillingReading, PlusVibeBilling } from '../../shared/plusvibe-billing';
import { Dialog } from './dialog';
import { BillingHistory } from './billing-history';

const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 4 });
const count = new Intl.NumberFormat('ru-RU');
const timestamp = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });
const rows: [BillingMetric, string][] = [
  ['balance', 'Баланс аккаунта'],
  ['spendToday', 'Траты сегодня'],
  ['spendMonth', 'Траты за текущий месяц'],
  ['requestsToday', 'Запросы сегодня'],
];

function Reading({ reading, format = rubles }: { reading?: BillingReading; format?: Intl.NumberFormat }) {
  if (!reading) return <>Нет данных</>;
  return <>{format.format(reading.value)}{reading.stale && <small title={timestamp.format(reading.updatedAt)}> (устарело)</small>}</>;
}

export function Billing({ connectionRevision }: { connectionRevision: number }) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<PlusVibeBilling>();
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);

  async function refresh() {
    setRefreshing(true);
    setFailed(false);
    try {
      await window.amadeus.refreshPlusVibeBilling();
    } catch {
      setFailed(true);
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    const unsubscribe = window.amadeus.onPlusVibeBilling((billing) => {
      setSnapshot(billing);
      setFailed(false);
    });
    void refresh();
    return unsubscribe;
  }, []);

  const readings = snapshot?.readings ?? {};
  const updatedAt = Math.max(0, ...Object.values(readings).map((reading) => reading.updatedAt));
  const balance = readings.balance;
  const statusMessage = failed || snapshot?.status === 'unavailable' ? 'Не удалось получить данные о расходах.'
    : snapshot?.status === 'partial' ? 'Сводка доступна частично.'
    : snapshot?.status === 'no-key' ? 'Подключите PlusVibeAPI, чтобы получить данные.' : '';

  return (
    <div className="billing">
      <span>Баланс <strong><Reading reading={balance && { ...balance, stale: balance.stale || failed }} /></strong></span>
      <button type="button" aria-haspopup="dialog" aria-controls="billing-dialog" onClick={() => setOpen(true)}>Расходы</button>
      <Dialog id="billing-dialog" labelledBy="billing-title" open={open} onCancel={() => setOpen(false)}>
        <h2 id="billing-title">Расходы PlusVibeAPI</h2>
        <p>Статистика по подключённому ключу.</p>
        <dl className="billing-summary">
          {rows.map(([metric, label]) => {
            const reading = readings[metric];
            return <div key={metric}><dt>{label}</dt><dd>
              <Reading reading={reading && { ...reading, stale: reading.stale || failed }} format={metric === 'requestsToday' ? count : rubles} />
            </dd></div>;
          })}
          <div><dt>Последнее обновление данных</dt><dd>{updatedAt ? <time dateTime={new Date(updatedAt).toISOString()}>{timestamp.format(updatedAt)}</time> : 'Нет данных'}</dd></div>
        </dl>
        <p role="status">{refreshing ? 'Обновление…' : statusMessage}</p>
        <div className="appearance-actions">
          <button className="accent-button" type="button" disabled={refreshing || snapshot?.status === 'no-key'} onClick={() => void refresh()}>Обновить</button>
          <button type="button" onClick={() => setOpen(false)}>Закрыть</button>
        </div>
        {open && <BillingHistory key={connectionRevision} />}
      </Dialog>
    </div>
  );
}
