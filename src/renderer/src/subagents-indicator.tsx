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

function formatTokens(input: number, output: number): string {
  const total = input + output;
  if (total === 0) return '';
  return total >= 1000 ? `${(total / 1000).toFixed(1)}k ток.` : `${total} ток.`;
}

export function SubagentsIndicator({ items, teams, sessionId }: { teams?: React.ReactNode; items: SubagentUpdate[]; sessionId?: string }) {
  const runningCount = items.filter((item) => item.status === 'running').length;
  const badgeCount = runningCount > 0 ? runningCount : items.length;
  const label = runningCount > 0
    ? `Активные субагенты: ${runningCount}`
    : `Субагенты: ${items.length}`;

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
          </span>
        </div>
        {teams}
        <ul className="subagents-list">
          {items.map((item) => {
            const tokens = formatTokens(item.inputTokens, item.outputTokens);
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
                  {tokens && <span>{tokens}</span>}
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
