import { followingMessages } from '../../shared/rollback';
import { Avatar, feedPhoto } from './avatar';
import { useMemo } from 'react';
import kurisu from './kurisu.png?inline';
import type { AccountState } from '../../shared/account';
import { providerMessages } from '../../shared/provider-errors';
import type { AnswerStream } from './answer-stream';
import { memo, useState, useSyncExternalStore, useLayoutEffect, useRef } from 'react';
import { type ChatActivity, type ChatError, type ChatEvent, type RunIdentity } from '../../shared/chat';
import type { EditDecision, EditOutcome, EditPreview } from '../../shared/edit-preview';
import { EditPreviewCard } from './edit-preview-card';
import type { Session } from '../../shared/workspace';
import { MessageMarkdown } from './message-markdown';
import { useFeedScroll } from './use-feed-scroll';
import { AttachmentList } from './attachment-list';

const chatErrors: Record<ChatError, string> = {
  ...providerMessages,
  'agent-limit': 'Достигнут лимит задачи. Проверьте журнал работы и настройки → Дополнительно.',
};

type PendingEdit = RunIdentity & { preview: EditPreview };
const editMessages: Record<EditOutcome, string> = {
  applied: 'Правка применена', rejected: 'Правка отклонена',
  conflict: 'Путь занят или изменился после предпросмотра', failed: 'Не удалось записать правку',
};

const activityTime = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function ActivityLog({ entries, running, reviewing }: { entries: ChatActivity[]; running: boolean; reviewing: boolean }) {
  const [visited, setVisited] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);

  function scrollToLatest() {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }

  useLayoutEffect(scrollToLatest, [entries.length, running, visited]);

  if (!running && !entries.length) return null;
  return <details className="activity-log" open={running || undefined} onToggle={(event) => {
    if (event.currentTarget.open) { setVisited(true); scrollToLatest(); }
  }}>
    <summary>
      {running && <span className="activity-indicator" aria-hidden="true" />}
      <span role="status">{running ? reviewing ? 'Ожидает решения по правке' : 'Работает…' : 'Журнал работы'}</span>
      {entries.length > 0 && <span className="activity-count">{entries.length}</span>}
    </summary>
    {(running || visited) && entries.length > 0 && <ol ref={listRef} aria-label="Этапы запроса">
      {entries.map((entry, index) => <li key={index}>
        <time dateTime={entry.time}>{activityTime.format(new Date(entry.time))}</time>
        {entry.tool ? <details className="tool-result">
          <summary className={entry.tool.failed ? 'tool-error' : undefined}>{entry.text}</summary>
          <pre>{entry.tool.details}</pre>
        </details> : <span>{entry.text}</span>}
      </li>)}
    </ol>}
  </details>;
}

const CloudLog = memo(function CloudLog({ turn }: { turn: Session['turns'][number] }) {
  const [visited, setVisited] = useState(false);
  const journal = turn.cloudJournal;
  if (!journal) return null;
  return <details className="activity-log" onToggle={event => {
    if (event.currentTarget.open) setVisited(true);
  }}>
    <summary>Журнал агента из облака · {journal.events.length} вызовов</summary>
    {visited && <>
      <p>{turn.modelId} · Токены: вход {journal.inputTokens ?? '—'}, выход {journal.outputTokens ?? '—'}</p>
      <ol>{journal.events.map((event, i) => <li key={i}>
        <time>{activityTime.format(event.at)}</time> {event.name} · {event.failed ? 'Ошибка или отказ' : 'Завершено'}
        {event.durationMs != null && ` · ${event.durationMs} мс`}
        {event.engine && ` · ${event.engine}`}
        {event.results != null && ` · результатов: ${event.results}`}
      </li>)}</ol>
      {journal.omitted > 0 && <p>Не вошло в сводку: {journal.omitted}</p>}
    </>}
  </details>;
});

const noSubscription = () => () => {};

function Segment({ stream, offset, entries, reviewing, text, running }: {
  stream?: AnswerStream; text: string; running: boolean; offset: number; entries: ChatActivity[]; reviewing: boolean;
}) {
  const read = stream?.getSnapshot ?? (() => text);
  const snapshot = useSyncExternalStore(stream?.subscribe ?? noSubscription, read, read);
  const content = stream ? snapshot.slice(offset) : snapshot;
  return <>
    <StableLog entries={entries} running={running && !content.trim()} reviewing={reviewing} />
    {content && <MessageMarkdown text={content} streaming={running} />}
  </>;
}

const StableLog = memo(ActivityLog);

const TurnTimeline = memo(function TurnTimeline({ turn, reviewing, stream }: { stream?: AnswerStream; turn: Session['turns'][number]; reviewing: boolean }) {
  const groups: { offset: number; entries: ChatActivity[] }[] = [{ offset: 0, entries: [] }];
  let current = groups[0];
  for (const entry of turn.activity ?? []) {
    const offset = entry.offset ?? 0;
    if (offset > current.offset && offset <= turn.answer.length && turn.answer.slice(current.offset, offset).trim()) {
      current = { offset, entries: [] };
      groups.push(current);
    }
    current.entries.push(entry);
  }

  return groups.map(({ offset, entries }, index) => {
    const text = turn.answer.slice(offset, groups[index + 1]?.offset);
    const running = turn.status === 'running' && index === groups.length - 1;
    return <Segment key={offset} stream={running ? stream : undefined} offset={offset}
      entries={entries} reviewing={reviewing} text={text} running={running} />;
  });
});

export const SessionFeed = memo(function SessionFeed({ user, systemName, session, stream, ready, pendingEdit, editOutcome, onRollback, onEditDecision, onDownloadAttachment }: {
  user?: AccountState['user']; systemName: string;
  session?: Session; stream?: AnswerStream; ready: boolean; pendingEdit?: PendingEdit;
  editOutcome?: Extract<ChatEvent, { type: 'editOutcome' }>;
  onRollback?: (runId: string, side: 'user' | 'assistant', count: number) => void;
  onEditDecision: (edit: PendingEdit, decision: EditDecision['decision']) => Promise<void>;
  onDownloadAttachment?: (sessionId: string, runId: string, mediaId: string) => Promise<string | undefined>;
}) {
  const counts = useMemo(() => followingMessages(session?.turns ?? []), [session?.turns]);
  function rollbackButton(runId: string, side: 'user' | 'assistant') {
    const count = counts.get(runId)?.[side];
    if (!count || !onRollback) return null;
    return <button type="button" className="turn-rollback" onClick={() => onRollback(runId, side, count)}>
      Откатить до этого сообщения
    </button>;
  }
  const author = user ?? { name: systemName };
  const pixels = session?.turns.length ? user?.pixels : undefined;
  const photo = useMemo(() => feedPhoto(pixels), [pixels]);
  const { feedRef, contentRef, atEnd, jumpToEnd } = useFeedScroll();

  return (
    <div className="feed-region">
      <section ref={feedRef} className="message-feed" aria-label="Лента сообщений" tabIndex={0}>
        <div ref={contentRef} className="feed-content">
          {!session?.turns.length && (
            <div className="empty-stage">
              <img className="empty-stage-mark" src={kurisu} alt="" />
              <h2>{!ready ? 'Загрузка…' : 'Amadeus'}</h2>
              {(!ready || !session) && (
                <p>{!ready ? 'Подготавливаем историю чатов.' : 'Создайте новый чат на боковой панели.'}</p>
              )}
            </div>
          )}
          {session?.turns.map((turn) => (
            <div className="chat-turn" key={turn.runId}>
              <article className="message turn-row message-user-turn" aria-label={author.name}>
                <div className="turn-avatar" title={author.name}>
                  {photo
                    ? <span className="account-avatar" aria-hidden="true"><img src={photo} alt="" draggable={false} /></span>
                    : <Avatar user={author} />}
                </div>
                <div className="turn-body">
                  <div className="message-user">
                    {!turn.prompt.trim() && !turn.attachments?.length && <small>Вложение недоступно</small>}
                    {turn.prompt.trim() && <p className="chat-text">{turn.prompt}</p>}
                    {!!turn.attachments?.length && <AttachmentList files={turn.attachments}
                      onDownload={onDownloadAttachment && session ? (mediaId) => onDownloadAttachment(session.id, turn.runId, mediaId) : undefined} />}
                  </div>
                  {rollbackButton(turn.runId, 'user')}
                </div>
              </article>
              {turn.status !== 'prompt' && <article className="message turn-row message-assistant" aria-label="Amadeus">
                <div className="turn-avatar">
                  <img className="message-mark" src={kurisu} alt="" />
                </div>
                <div className="turn-body">
                  <div className="assistant-bubble">
                  {turn.cloudJournal && !turn.activity?.length && <CloudLog turn={turn} />}
                  <TurnTimeline turn={turn} stream={stream?.runId === turn.runId ? stream : undefined} reviewing={pendingEdit?.runId === turn.runId} />
                  {editOutcome?.runId === turn.runId && <p role="status">{editMessages[editOutcome.outcome]}: <code>{editOutcome.path}</code>.</p>}
                  {pendingEdit?.sessionId === session.id && pendingEdit.runId === turn.runId
                    ? <EditPreviewCard key={pendingEdit.preview.proposalId} preview={pendingEdit.preview} onDecision={(decision) => onEditDecision(pendingEdit, decision)} />
                    : null}
                  {turn.status === 'done' && !turn.answer && <p role="status">Модель не вернула текст.</p>}
                  {turn.status === 'cancelled' && <p role="status">Ответ остановлен.</p>}
                  {turn.status === 'interrupted' && <p role="status">Ответ прерван.</p>}
                  {turn.status === 'error' && !turn.error && <p role="alert">Ошибка генерации.</p>}
                  {turn.error === 'timeout' ? <p role="alert">
                    Провайдер не ответил вовремя. {turn.answer ? 'Часть ответа осталась в чате. Можно попросить продолжить.' : 'Ответ не получен.'}
                    {turn.mode === 'agent' && ' Перед повтором проверь журнал: часть действий могла выполниться.'}
                  </p> : turn.error && <p role="alert">{chatErrors[turn.error]}</p>}
                  </div>
                  {rollbackButton(turn.runId, 'assistant')}
                </div>
              </article>}
            </div>
          ))}
        </div>
      </section>
      {!atEnd && <button className="jump-to-end" type="button" onClick={() => {
        feedRef.current?.focus({ preventScroll: true });
        jumpToEnd();
      }}>К последнему сообщению ↓</button>}
    </div>
  );
});
