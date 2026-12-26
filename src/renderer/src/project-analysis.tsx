import { useEffect, useMemo, useRef, useState } from 'react';
import { batches, type Destination, type Notes } from '../../shared/project-summary';
import { notesSchema } from '../../shared/account-data';
import type { Session } from '../../shared/workspace';

const labels = { architecture: 'Архитектура', conventions: 'Договорённости', progress: 'Состояние', plans: 'Планы' };
export function ProjectAnalysis({ projectId, sessions, destination, memory, apply }: {
  projectId: string; sessions: Session[]; destination: Destination; memory: Notes; apply: (notes: Notes) => void;
}) {
  const [selected, choose] = useState<string[]>([]);
  const [checkpoint, setPoint] = useState<{ next: number; ticket: string; persistent: boolean; draft: Notes; parts: string[]; destination: Destination; seed: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const eligible = sessions.filter(s => s.projectId === projectId && s.turns.some(t => t.status === 'done' && t.mode === 'agent'));
  const parts = useMemo(() => checkpoint?.parts ?? batches(projectId, sessions.filter(s => selected.includes(s.id))), [projectId, sessions, selected, checkpoint]);
  const target = checkpoint?.destination ?? destination;
  const next = checkpoint?.next ?? 0;
  const tokens = Math.ceil(parts.slice(next).reduce((sum,text) => sum + text.length,0) / 3 + (parts.length-next) * 1600);
  const scope = { projectId, providerId: target.providerId, target: target.target, modelId: target.modelId };
  const seed = JSON.stringify(notesSchema.parse(memory));
  async function preview(reset = false) {
    if (reset && !window.confirm('Удалить весь локальный прогресс этого проекта для текущей модели? Заметки в редакторе останутся.')) return;
    setBusy(true); setError('');
    try {
      const r = await window.amadeus.account({ action: 'project-preview', ...scope, notes: notesSchema.parse(memory), parts, reset });
      if (!r.projectProgress) throw Error();
      setPoint(reset ? undefined : { ...r.projectProgress, draft: notesSchema.parse(r.summary), parts, destination: target, seed });
    } catch { setError('Не удалось проверить прогресс. Проверь доступность модели и локального хранилища.'); }
    finally { setBusy(false); }
  }
  async function run() {
    if (!checkpoint || !window.confirm(`Отправить заметки и тексты агентных диалогов (${parts.length-next} пак.) через ${target.name} модели ${target.target}? В текстах могут быть секреты и код. Запросы могут быть платными.`)) return;
    setBusy(true); setError(''); stop.current = false;
    let ticket = checkpoint.ticket;
    try {
      for (let i = next; i < parts.length && !stop.current; i++) {
        const r = await window.amadeus.account({ action: 'project-summary', ...scope, ticket, text: parts[i] });
        if (!r.projectProgress) throw Error();
        ticket = r.projectProgress.ticket;
        setPoint({ ...checkpoint, ...r.projectProgress, draft: notesSchema.parse(r.summary) });
      }
    } catch { setError('Не удалось обработать пакет. Проверь модель и подключение, затем проверь прогресс заново.'); }
    finally { setBusy(false); }
  }
  return <details><summary>Сформировать память проекта · {eligible.length} сессий</summary>
    <p>Только завершённые вопросы и ответы агента этой папки. Без отдельных файлов и журнала. Тексты и заметки могут содержать код и личные данные. Проверь перед отправкой.</p>
    {!checkpoint && !busy && <><button type="button" onClick={() => choose(eligible.map(s => s.id))}>Выбрать все</button>
      <button type="button" onClick={() => choose([])}>Снять выбор</button>
      <div style={{maxHeight:160, overflow:'auto'}}>{eligible.map(s => <label key={s.id} style={{display:'block'}}>
        <input style={{width:'auto'}} type="checkbox" checked={selected.includes(s.id)} onChange={e => choose(e.target.checked ? [...selected,s.id] : selected.filter(id => id !== s.id))} /> {s.title}
      </label>)}</div></>}
    <p>{target.name} · {target.target || 'выбери модель'} · {next}/{parts.length} пакетов. Осталось примерно {tokens} входных токенов, до {(parts.length-next)*3000} выходных.</p>
    <details><summary>Просмотреть исходный текст</summary><pre style={{maxHeight:200, overflow:'auto', whiteSpace:'pre-wrap'}}>{parts.join('\n———\n')}</pre></details>
    <small>Каждый пакет обновляет предыдущие заметки. Для продолжения выбери те же сессии и проверь прогресс. Новый анализ заменит прежнюю цепочку после первого успешного запроса.</small>
    {checkpoint && <p>{checkpoint.persistent ? 'Черновики сохраняются на устройстве в зашифрованном виде.' : 'Новый прогресс — только до закрытия приложения.'} Осталось запросов: {parts.length-next}.</p>}
    {busy && checkpoint && <button type="button" onClick={() => { stop.current = true; }}>Остановить после пакета</button>}
    {!busy && !checkpoint && <button type="button" disabled={!parts.length || !target.modelId || !target.target} onClick={() => void preview()}>Проверить прогресс без отправки</button>}
    {!busy && checkpoint && (checkpoint.seed !== seed ? <p>Заметки изменились. Вернись к выбору и проверь прогресс заново.</p> : next < parts.length && <button type="button" onClick={() => void run()}>{next ? 'Продолжить' : 'Отправить на анализ…'}</button>)}
    {error && <p role="alert">{error}</p>}
    {checkpoint && !busy && next > 0 && checkpoint.seed === seed && <>
      {(Object.keys(labels) as (keyof Notes)[]).map(k => memory[k] === checkpoint.draft[k] ? null : <details key={k} open>
        <summary>{labels[k]}</summary><div style={{whiteSpace:'pre-wrap', overflowWrap:'anywhere'}}><del>{memory[k]}</del><br/><ins>{checkpoint.draft[k]}</ins></div>
      </details>)}
      <button type="button" onClick={() => { apply(checkpoint.draft); setPoint(undefined); }}>Подставить в редактор</button>
    </>}
    {checkpoint && !busy && <button type="button" onClick={() => { setPoint(undefined); setError(''); }}>Вернуться к выбору</button>}
    {!busy && target.target && <button type="button" onClick={() => void preview(true)}>Удалить локальный прогресс</button>}
  </details>;
}
