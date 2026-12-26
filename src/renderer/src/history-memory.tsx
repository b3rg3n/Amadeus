import { useEffect, useRef, useState } from 'react';
import type { HistoryFact, AccountState } from '../../shared/account';
import type { Session } from '../../shared/workspace';
import { historyPlan, mergeFacts, selectAllFacts } from './history-plan';

export type HistoryTarget = { providerId: string; modelId: string; target: string; name: string };

export function HistoryMemory({ sync, chats, destination, update }: {
  sync: NonNullable<AccountState['sync']>; chats: Session[]; destination: HistoryTarget;
  update: (state: AccountState) => void;
}) {
  const [plan, setPlan] = useState<ReturnType<typeof historyPlan>>();
  const [progress, setProgress] = useState('');
  const [notice, setNotice] = useState('');
  const [items, setItems] = useState<HistoryFact[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const { owner } = sync;
  const { providerId, modelId, target, name } = destination;

  const [cached, setCached] = useState<HistoryFact[]>([]);
  const [persistent, setPersistent] = useState(false);
  const [historyScope, setHistoryScope] = useState('');

  async function preview(reset = false) {
    if (!modelId || !providerId) return setNotice('Сначала выбери провайдера и модель в чате.');
    const next = historyPlan(chats, sync.tracked);
    if (!next.count && !reset) return setNotice('Нет подходящих сообщений. Сначала синхронизируй чаты.');
    setNotice('');
    setProgress('Проверка локального прогресса…');
    try {
      const result = await window.amadeus.account({ action: 'history-preview', owner, providerId, modelId, target, batches: next.batches, reset });
      const batches = result.pendingHistory;
      if (!batches || !result.candidates || !result.historyScope) throw Error();
      setHistoryScope(result.historyScope);
      setPersistent(!!result.persistentHistory);
      setCached(mergeFacts(result.candidates));
      const tokens = batches.flat().reduce((n, text) => n + Math.ceil(JSON.stringify(text).length / 3), 200 * batches.length);
      setPlan({ ...next, batches, tokens });
    } catch {
      setPlan(undefined);
      setNotice('Не удалось проверить прогресс. Проверь модель и доступность памяти.');
    } finally { setProgress(''); }
  }

  async function analyze(batches: string[][]) {
    stop.current = false;
    setPlan(undefined);
    const found: HistoryFact[] = [...cached];
    let done = 0;
    try {
      for (const messages of batches) {
        if (stop.current) break;
        setProgress(`Анализ: пакет ${done + 1} из ${batches.length}`);
        const response = await window.amadeus.account({ action: 'history-facts', historyScope, owner, providerId, modelId, target, messages });
        if (!response.candidates) throw new Error();
        found.push(...response.candidates);
        done++;
      }
    } catch {
      setNotice('Анализ прерван. Проверь подключение, модель и формат её ответа. ');
    } finally {
      const results = mergeFacts(found);
      setNotice(prev => `${prev}Обработано пакетов: ${done} из ${batches.length}. Предложений: ${results.length}.`);
      setItems(results);
      setProgress('');
    }
  }

  async function save() {
    setSaving(true);
    try {
      const state = await window.amadeus.account({ action: 'remember-history', owner, items: selected.map(i => items[i]) });
      update(state);
      if (state.remembered) {
        setNotice(`Сохранено фактов: ${selected.length}.`);
        setItems([]);
        setSelected([]);
      } else setNotice(state.message ?? 'Не удалось сохранить факты.');
    } catch { setNotice('Ошибка связи с приложением.'); }
    finally { setSaving(false); }
  }

  return <div>
    {notice && <p role="status">{notice}</p>}
    {progress ? <><p role="status">{progress}</p>
      <button type="button" onClick={() => { stop.current = true; }}>Остановить после текущего пакета</button></>
      : plan ? <>
        <p>Провайдер: <b>{name || providerId}</b> · {target}. Сообщений: {plan.count}. Пропущено длинных: {plan.skipped}.</p>
        <p>Будут отправлены тексты твоих сообщений из локальных чатов всех проектов, связанных с этим аккаунтом, включая очередь синхронизации. В них могут быть личные данные и секреты. Без ответов модели и вложений.</p>
        <p>Запросов: {plan.batches.length}. Примерно {plan.tokens} входных токенов, до {plan.batches.length * 1200} выходных. Возможна оплата. Проверь факты перед сохранением.</p>
        <p>К отправке: {plan.batches.flat().length} из {plan.count}. Предложений из прошлых пакетов: {cached.length}.
          {persistent ? ' Предложения и отпечатки сообщений сохраняются на устройстве в зашифрованном виде.' : ' Прогресс доступен только до закрытия приложения.'}</p>
        {!plan.batches.length && <p>История уже обработана. Новые запросы не нужны.</p>}
        {!!plan.batches.length && <button type="button" onClick={() => void analyze(plan.batches)}>Отправить оставшиеся на анализ</button>}
        {!!cached.length && <button type="button" onClick={() => void analyze([])}>Посмотреть найденное без отправки</button>}
        <button type="button" onClick={() => {
          if (window.confirm('Удалить локальный прогресс для этой модели? Следующий анализ всей истории может быть платным. Факты профиля останутся.')) void preview(true);
        }}>Сбросить прогресс</button>
        <button type="button" onClick={() => setPlan(undefined)}>Отмена</button>
      </> : items.length ? <>
        <p>Если у факта несколько значений, «Выбрать всё» оставит твой выбор или отметит первый вариант.</p>
        <button type="button" disabled={saving} onClick={() => setSelected(selectAllFacts(items, selected))}>Выбрать всё</button>
        <button type="button" disabled={saving || !selected.length} onClick={() => setSelected([])}>Снять выбор</button>
        {selected.length > 500 && <p role="alert">В профиле может быть не больше 500 фактов. Уменьши выбор.</p>}
        <div style={{ maxHeight: 300, overflowY: 'auto', overflowWrap: 'anywhere' }}>
          {items.map(({ key, value, previous }, i) => <label className="sync-toggle" key={i}>
            <input type="checkbox" disabled={saving} checked={selected.includes(i)} onChange={e => {
              const rest = selected.filter(j => items[j].key.toLowerCase() !== key.toLowerCase());
              setSelected(e.currentTarget.checked ? [...rest, i] : rest);
            }} />
            <span><b>{key}</b>: {previous !== undefined && <><del>{previous}</del> → </>}{value}</span>
          </label>)}
        </div>
        <button type="button" disabled={saving || !selected.length || selected.length > 500} onClick={() => void save()}>Сохранить выбранные ({selected.length})</button>
        <button type="button" disabled={saving} onClick={() => { setItems([]); setSelected([]); setNotice(''); }}>Отменить</button>
      </> : <button type="button" onClick={() => void preview()}>Сформировать память из истории</button>}
  </div>;
}
