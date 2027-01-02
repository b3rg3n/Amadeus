import { NumberField } from './number-field';
import { useEffect, useState } from 'react';
import type { BillingReading, BillingUpdate } from '../../shared/billing';
import { Dialog } from './dialog';
import { BillingHistory } from './billing-history';

const count = new Intl.NumberFormat('ru-RU');
const timestamp = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });

function Reading({ reading, format }: { reading?: BillingReading; format: Intl.NumberFormat }) {
  if (!reading) return <>Нет данных</>;
  return <>{format.format(reading.value)}{reading.stale && <small title={timestamp.format(reading.updatedAt)}> (устарело)</small>}</>;
}

const periods = { daily: 'на день', weekly: 'на неделю', monthly: 'на месяц', never: 'на всё время' };

export function Billing({ providerId, owner }: { providerId: string; owner?: string }) {
  const alertKey = `low:${providerId}:${owner ?? 'guest'}`;
  const [low, setLow] = useState(() => localStorage.getItem(alertKey) ?? '');
  const [open, setOpen] = useState(false);
  const [update, setUpdate] = useState<BillingUpdate>();
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);

  async function refresh() {
    setRefreshing(true);
    setFailed(false);
    try {
      await window.amadeus.refreshBilling(providerId);
    } catch {
      setFailed(true);
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    const unsubscribe = window.amadeus.onBilling((billing) => {
      if (billing.providerId !== providerId) return;
      setUpdate(previous => previous && previous.revision > billing.revision ? previous : billing);
      setFailed(false);
    });
    void refresh();
    return unsubscribe;
  }, [providerId]);

  if (!update) return null;
  const { snapshot, display: { header, name, rows, description, currency } } = update;
  const subscription = header === 'rolling';
  const money = subscription ? new Intl.NumberFormat('ru-RU', { style: 'percent' })
    : new Intl.NumberFormat('ru-RU', { style: 'currency', currency, maximumFractionDigits: currency === 'USD' ? 6 : 4 });

  const readings = snapshot?.readings ?? {};
  const updatedAt = Math.max(0, ...Object.values(readings).map((reading) => reading.updatedAt));
  const balance = readings[header];
  const statusMessage = failed || snapshot?.status === 'unavailable' ? 'Не удалось получить данные о расходах.'
    : snapshot?.status === 'partial' ? 'Сводка доступна частично.'
    : snapshot?.status === 'no-key' ? `Подключите ${name}, чтобы получить данные.` : '';

  return (
    <div className="billing">
      <button
        type="button"
        className="billing-trigger"
        aria-haspopup="dialog"
        aria-controls="billing-dialog"
        aria-label={`Расходы ${name}`}
        title={balance ? `Расходы ${name} · обновлено ${timestamp.format(balance.updatedAt)}` : `Расходы ${name}`}
        onClick={() => setOpen(true)}
      >
        {!subscription && balance && !balance.stale && !failed && low && balance.value <= Number(low) && (
          <span className="billing-low-dot" aria-label="Мало средств" title="Мало средств" />
        )}
        <strong><Reading format={money} reading={balance && { ...balance, stale: balance.stale || failed }} /></strong>
      </button>
      <Dialog id="billing-dialog" labelledBy="billing-title" open={open} onCancel={() => setOpen(false)}>
        <h2 id="billing-title">{subscription ? 'Лимиты' : 'Расходы'} {name}</h2>
        <p>{description}</p>
        {!subscription && <>
        <p>При запуске сверяется баланс. После первого ответа в чате модель может создать название, а в режиме «Чат» с умной памятью — предложить факт. Эти запросы могут оплачиваться отдельно. Если фоновая модель не выбрана, используется основная.</p>
        <NumberField label={`Предупреждать при остатке ≤ (${currency})`} min={0} increment={0.1}
          placeholder="Выкл." value={low} onValue={next => { setLow(next); localStorage.setItem(alertKey, next); }} />
        </>}
        <dl className="billing-summary">
          {rows.map(([metric, label]) => {
            const reading = readings[metric];
            if (!reading && ['reserved', 'spent', 'remaining'].includes(metric)) return null;
            return <div key={metric}><dt>{label}{reading?.resetsAt && ` · сброс ${timestamp.format(reading.resetsAt)}`}{metric === 'limit' && snapshot?.limitReset && ` ${periods[snapshot.limitReset]}`}</dt><dd>
              {metric === 'limit' && !reading && readings.spendTotal && !readings.spendTotal.stale ? 'Не задан' : <Reading reading={reading && { ...reading, stale: reading.stale || failed }} format={metric === 'requestsToday' ? count : money} />}
            </dd></div>;
          })}
          <div><dt>Последнее обновление данных</dt><dd>{updatedAt ? <time dateTime={new Date(updatedAt).toISOString()}>{timestamp.format(updatedAt)}</time> : 'Нет данных'}</dd></div>
        </dl>
        <p role="status">{refreshing ? 'Обновление…' : statusMessage}</p>
        <div className="appearance-actions">
          <button className="accent-button" type="button" disabled={refreshing || snapshot?.status === 'no-key'} onClick={() => void refresh()}>Обновить</button>
          <button type="button" onClick={() => setOpen(false)}>Закрыть</button>
        </div>
        {open && update.hasHistory && <BillingHistory owner={owner} provider={providerId} key={update.revision} revision={update.revision} currency={currency} />}
      </Dialog>
    </div>
  );
}
