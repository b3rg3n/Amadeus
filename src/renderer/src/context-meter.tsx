import { useMemo, useState } from 'react';
import type { Session } from '../../shared/workspace';
import type { Attachment } from '../../shared/attachment';
import { requestHistory, turnProvider } from '../../shared/history';
import { Dialog } from './dialog';

interface MeterProps {
  fullHistory?: boolean; sharedHistory?: boolean;
  turns: Session['turns'];
  modelId: string;
  providerId: string;
  limit?: number;
  draft: string;
  files: Attachment[];
}

const format = (value: number) => value.toLocaleString('ru-RU');
const textSize = (files?: Attachment[]) => files?.reduce((sum, file) =>
  sum + (file.type === 'text' ? file.content.length : 0), 0) ?? 0;

export function contextSnapshot(turns: Session['turns'], providerId: string, modelId: string, sharedHistory = false, fullHistory = false) {
  const { history, shortened, skipped } = requestHistory(turns, providerId, sharedHistory, fullHistory);
  const last = history.at(-1);
  // Each round already includes earlier messages and tool results.
  const usage = !shortened && last && turnProvider(last) === providerId && last.modelId === modelId &&
    Boolean(last.sharedHistory) === sharedHistory ? last.usage : undefined;
  if (usage) return { historyLength: history.length - (shortened - skipped), shortened, skipped, used: usage.inputTokens + usage.outputTokens, usage };
  let characters = 0;
  for (const turn of history) {
    if (turn.answer || turn.status === 'running') {
      characters += turn.prompt.length + turn.answer.length + textSize(turn.attachments);
    }
  }
  return { historyLength: history.length - (shortened - skipped), shortened, skipped, used: Math.ceil(characters / 3), usage: undefined };
}

export function ContextMeter({ fullHistory, sharedHistory, turns, modelId, providerId, limit, draft, files }: MeterProps) {
  const [open, setOpen] = useState(false);
  const snapshot = useMemo(() => contextSnapshot(turns, providerId, modelId, sharedHistory, fullHistory), [turns, providerId, modelId, sharedHistory, fullHistory]);
  const extra = Math.ceil((draft.length + textSize(files)) / 3);
  const used = snapshot.used + extra;
  const estimate = extra || files.length || (!snapshot.usage && used) ? '≈' : '';
  const percent = limit ? used * 100 / limit : 0;
  const color = percent >= 90 ? '#ff657b' : percent >= 75 ? '#f5b95e' : '#65cbb5';
  const label = !limit ? '—' : percent > 0 && percent < 1 ? '<1%' : percent > 999 ? '>999%' : `${Math.floor(percent)}%`;
  const title = `${snapshot.shortened ? 'История сокращена · ' : ''}Контекст: ${estimate}${format(used)}${limit ? ` из ${format(limit)} токенов (${label})` : ' токенов · лимит неизвестен'}`;
  function ring(size: number) {
    return <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="17" fill="none" stroke="var(--muted)" opacity="0.35" strokeWidth="3" />
      {percent > 0 && <circle cx="20" cy="20" r="17" fill="none" stroke={color} strokeWidth="3" pathLength="100"
        transform="rotate(-90 20 20)" strokeDasharray={`${Math.min(100, percent)} 100`} />}
      <text x="20" y="20" textAnchor="middle" dominantBaseline="central" fill="currentColor" fontSize={label.length > 3 ? 9 : 11} fontWeight="600">{label}</text>
    </svg>;
  }
  return <>
    <button className="attach-button context-meter" type="button" title={title} aria-label={title} aria-haspopup="dialog" onClick={() => setOpen(true)}>{ring(36)}</button>
    <Dialog id="context-dialog" className="context-dialog" labelledBy="context-title" open={open} onCancel={() => setOpen(false)}>
      <header><h2 id="context-title">Окно контекста</h2><button type="button" aria-label="Закрыть" onClick={() => setOpen(false)}>×</button></header>
      <div className="context-summary">{ring(86)}<div><strong>{modelId || 'Модель не выбрана'}</strong><br />{estimate}{format(used)} {limit ? `из ${format(limit)} токенов` : 'токенов · лимит неизвестен'}</div></div>
      {snapshot.shortened > 0 && <p>История сокращена: пар без изменений — {snapshot.historyLength}, фрагментов без вложений — {snapshot.shortened - snapshot.skipped}, пропущено пар — {snapshot.skipped}. Полную историю можно вернуть в «Настройки → Дополнительно».</p>}
      <dl>
        {snapshot.usage && <><dt>Вход</dt><dd>{format(snapshot.usage.inputTokens)}</dd><dt>Ответ</dt><dd>{format(snapshot.usage.outputTokens)}</dd></>}
        {extra > 0 && <><dt>Черновик</dt><dd>≈{format(extra)}</dd></>}
        {limit && <><dt>{used > limit ? 'Сверх лимита' : 'Осталось'}</dt><dd>{estimate}{format(Math.abs(limit - used))}</dd></>}
      </dl>
      <p>{snapshot.usage ? 'Данные API за последний шаг. Результаты инструментов могут не попасть в следующий запрос.' : 'Оценка по тексту переписки: примерно один токен на три символа. Вызовы инструментов не учтены.'}
        {!!(extra || files.length) && ' Черновик учтён приблизительно.'}
        {(!snapshot.usage || files.length > 0) && ' В оценку входят только текстовые вложения.'}</p>
    </Dialog>
  </>;
}
