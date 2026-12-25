import { useEffect, useMemo, useRef, useState } from 'react';
import { batches, type Destination, type Notes } from '../../shared/project-summary';
import { notesSchema } from '../../shared/account-data';
import type { Session } from '../../shared/workspace';

const labels = { architecture: 'Архитектура', conventions: 'Договорённости', progress: 'Состояние', plans: 'Планы' };
export function ProjectAnalysis({ projectId, sessions, destination, memory, apply }: {
  projectId: string; sessions: Session[]; destination: Destination; memory: Notes; apply: (notes: Notes) => void;
}) {
  const [selected, choose] = useState<string[]>([]);
  const [checkpoint, setPoint] = useState<{ next: number; draft: Notes; parts: string[]; destination: Destination }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const eligible = sessions.filter(s => s.projectId === projectId && s.turns.some(t => t.status === 'done' && t.mode === 'agent'));
  const parts = useMemo(() => checkpoint?.parts ?? batches(projectId, sessions.filter(s => selected.includes(s.id))), [projectId, sessions, selected, checkpoint]);
  const target = checkpoint?.destination ?? destination;
  const next = checkpoint?.next ?? 0;
  const tokens = Math.ceil(parts.slice(next).reduce((sum,text) => sum + text.length,0) / 3 + (parts.length-next) * 1600);
  async function run() {
    if (!window.confirm(`Отправить заметки и тексты агентных диалогов (${parts.length-next} пак.) через ${target.name} модели ${target.target}? В текстах могут быть секреты и код. Запросы могут быть платными.`)) return;
    setBusy(true); setError(''); stop.current = false;
    let draft = checkpoint?.draft ?? notesSchema.parse(memory);
    try {
      for (let i = next; i < parts.length && !stop.current; i++) {
        const r = await window.amadeus.account({ action: 'project-summary', providerId: target.providerId, target: target.target, modelId: target.modelId, notes: draft, text: parts[i] });
        draft = notesSchema.parse(r.summary);
        setPoint({ next: i + 1, draft, parts, destination: target });
      }
    } catch { setError('Не удалось обработать пакет. Проверь модель и подключение. Можно повторить с этого пакета.'); }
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
    <small>Каждый пакет получает обновлённые заметки предыдущего. Прогресс доступен до закрытия окна.</small>
    {busy ? <button type="button" onClick={() => { stop.current = true; }}>Остановить после пакета</button> : next < parts.length && <button type="button" disabled={!target.modelId || !target.target} onClick={() => void run()}>{next ? 'Продолжить' : 'Отправить на анализ…'}</button>}
    {error && <p role="alert">{error}</p>}
    {checkpoint && !busy && <>
      {(Object.keys(labels) as (keyof Notes)[]).map(k => memory[k] === checkpoint.draft[k] ? null : <details key={k} open>
        <summary>{labels[k]}</summary><div style={{whiteSpace:'pre-wrap', overflowWrap:'anywhere'}}><del>{memory[k]}</del><br/><ins>{checkpoint.draft[k]}</ins></div>
      </details>)}
      <button type="button" onClick={() => apply(checkpoint.draft)}>Подставить в редактор</button>
      <button type="button" onClick={() => { setPoint(undefined); setError(''); }}>Сбросить анализ</button>
    </>}
  </details>;
}
