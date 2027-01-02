import { useEffect, useState } from 'react';
import type { SubagentUpdate } from '../../shared/chat';

const roleLabels: Record<SubagentUpdate['role'], string> = {
  explorer: 'Разведчик',
  research: 'Исследователь',
  reviewer: 'Ревьюер',
  coder: 'Разработчик',
  executor: 'Сборка',
  general: 'Аналитик',
};

const statusLabels: Record<SubagentUpdate['status'], string> = {
  running: 'В работе',
  done: 'Готово',
  error: 'Ошибка',
  cancelled: 'Остановлен',
};

function formatCount(total: number): string {
  return total >= 1000 ? `${(total / 1000).toFixed(1)}k` : `${total}`;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  if (hours > 0) return `${hours} ч ${minutes} мин ${seconds} с`;
  return minutes > 0 ? `${minutes} мин ${seconds} с` : `${seconds} с`;
}

function formatSpeed(speed: number): string {
  return speed >= 10 ? `${Math.round(speed)}` : speed.toFixed(1);
}

function durationMs(item: SubagentUpdate, now: number): number | null {
  const started = Date.parse(item.startedAt);
  if (Number.isNaN(started)) return null;
  const finished = item.finishedAt ? Date.parse(item.finishedAt) : now;
  if (Number.isNaN(finished)) return null;
  return Math.max(0, finished - started);
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function SubagentsIndicator({ items, teams, sessionId }: { teams?: React.ReactNode; items: SubagentUpdate[]; sessionId?: string }) {
  const runningCount = items.filter((item) => item.status === 'running').length;
  const now = useNow(runningCount > 0);
  const badgeCount = runningCount > 0 ? runningCount : items.length;
  const label = runningCount > 0
    ? `Активные субагенты: ${runningCount}`
    : `Субагенты: ${items.length}`;
  const totalTokens = items.reduce((sum, item) => sum + item.inputTokens + item.outputTokens, 0);

  return (
    <div className="subagents-control">
      <button
        type="button"
        className="header-ghost-button subagents-trigger"
        popoverTarget="subagents-popover"
        aria-label={label}
        title={label}
        data-running={runningCount > 0 || undefined}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 8V4H8" />
          <rect x="4" y="8" width="16" height="12" rx="3" />
          <path d="M2 14h2M20 14h2" />
          <circle cx="9" cy="13.5" r="1" fill="currentColor" stroke="none" />
          <circle cx="15" cy="13.5" r="1" fill="currentColor" stroke="none" />
          <path d="M9.5 17h5" />
        </svg>
        {badgeCount > 0 && <span className="subagents-badge">{badgeCount}</span>}
      </button>
      <div id="subagents-popover" className="subagents-popover" popover="auto" aria-label="Список субагентов">
        <div className="subagents-popover-head">
          <strong>Субагенты</strong>
          <span className="subagents-popover-count">
            {runningCount > 0 ? `В работе: ${runningCount} из ${items.length}` : `Готово: ${items.length}`}
            {totalTokens > 0 && ` · ${formatCount(totalTokens)} ток.`}
          </span>
        </div>
        {teams}
        <ul className="subagents-list">
          {items.map((item) => {
            const ms = durationMs(item, now);
            const speed = ms !== null && ms > 0 && item.outputTokens > 0
              ? item.outputTokens / (ms / 1000)
              : null;
            return (
              <li key={item.id} className="subagent-item" data-status={item.status}>
                <div className="subagent-item-head">
                  <span className="subagent-status-dot" data-status={item.status} aria-hidden="true" />
                  <strong className="subagent-title">{item.title}</strong>
                  <span className="subagent-role-badge">{roleLabels[item.role]}</span>
                </div>
                <div className="subagent-step" role="status">
                  {item.status === 'running'
                    ? item.step
                    : item.status === 'done'
                      ? 'Завершено'
                      : `${statusLabels[item.status]} · ${item.step}`}
                </div>
                <div className="subagent-meta">
                  <span className="subagent-model">{item.model}</span>
                  <span>Раундов: {item.rounds}</span>
                  <span>Инструментов: {item.toolCalls}</span>
                  {item.inputTokens > 0 && <span>Вход: {formatCount(item.inputTokens)} ток.</span>}
                  {item.outputTokens > 0 && <span>Выход: {formatCount(item.outputTokens)} ток.</span>}
                  {ms !== null && <span>Время: {formatDuration(ms)}</span>}
                  {speed !== null && <span>{formatSpeed(speed)} ток/с с инструментами</span>}
                </div>
                {item.status === 'running' && sessionId && (
                  <button
                    type="button"
                    className="subagent-stop-button"
                    onClick={() => { void window.amadeus.stopChat({ sessionId, runId: item.id }); }}
                  >
                    Остановить
                  </button>
                )}
                {(item.summary || item.error) && item.status !== 'running' && (
                  <details className="subagent-details">
                    <summary>{item.error ? 'Текст ошибки' : 'Краткий итог'}</summary>
                    <pre>{item.error || item.summary}</pre>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
