import type { ChatError, ChatEvent, RunIdentity } from '../../shared/chat';
import type { EditDecision, EditOutcome, EditPreview } from '../../shared/edit-preview';
import { EditPreviewCard } from './edit-preview-card';
import type { Session } from '../../shared/workspace';
import { MessageMarkdown } from './message-markdown';
import { useFeedScroll } from './use-feed-scroll';

const chatErrors: Record<ChatError, string> = {
  'no-key': 'Добавьте API-ключ в настройках подключения.',
  unauthorized: 'Провайдер не принял ключ. Проверьте или замените его.',
  forbidden: 'У ключа нет доступа к этой модели.',
  'rate-limited': 'Слишком много запросов. Попробуйте позже.',
  network: 'Не удалось связаться с провайдером. Проверьте адрес API и подключение к сети.',
  unavailable: 'Не удалось начать чат или получить полный ответ провайдера.',
  'agent-limit': 'Достигнут лимит задачи: до 8 запросов модели и 20 вызовов инструментов.',
};

type PendingEdit = RunIdentity & { preview: EditPreview };
const editMessages: Record<EditOutcome, string> = {
  applied: 'Правка применена', rejected: 'Правка отклонена',
  conflict: 'Файл изменился. Модель получила запрос на новый diff', failed: 'Не удалось записать правку',
};

export function SessionFeed({ session, ready, pendingEdit, editOutcome, onEditDecision }: {
  session?: Session; ready: boolean; pendingEdit?: PendingEdit;
  editOutcome?: Extract<ChatEvent, { type: 'editOutcome' }>;
  onEditDecision: (edit: PendingEdit, decision: EditDecision['decision']) => Promise<void>;
}) {
  const { feedRef, contentRef, atEnd, jumpToEnd } = useFeedScroll();

  return (
    <div className="feed-region">
      <section ref={feedRef} className="message-feed" aria-label="Лента сообщений" tabIndex={0}>
        <div ref={contentRef} className="feed-content">
          {!session?.turns.length && <p className="empty-feed">
            {!ready ? 'Загрузка истории…' : session ? 'Выберите модель и напишите сообщение.' : 'Создайте сессию в этом проекте.'}
          </p>}
          {session?.turns.map((turn) => (
            <div className="chat-turn" key={turn.runId}>
              <article className="message message-user">
                <h2>Вы</h2>
                <p className="chat-text">{turn.prompt}</p>
              </article>
              <article className="message message-assistant">
                <h2><span className="brand-mark message-mark" aria-hidden="true">A</span> Amadeus</h2>
                {turn.answer && <MessageMarkdown text={turn.answer} />}
                {editOutcome?.runId === turn.runId && <p role="status">{editMessages[editOutcome.outcome]}: <code>{editOutcome.path}</code>.</p>}
                {pendingEdit?.sessionId === session.id && pendingEdit.runId === turn.runId
                  ? <EditPreviewCard key={pendingEdit.preview.proposalId} preview={pendingEdit.preview} onDecision={(decision) => onEditDecision(pendingEdit, decision)} />
                  : turn.status === 'running' && !turn.answer && <p role="status">Ожидаем ответ…</p>}
                {turn.status === 'done' && !turn.answer && <p role="status">Модель не вернула текст.</p>}
                {turn.status === 'cancelled' && <p role="status">Ответ остановлен.</p>}
                {turn.status === 'interrupted' && <p role="status">Ответ прерван.</p>}
                {turn.error && <p role="alert">{chatErrors[turn.error]}</p>}
              </article>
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
}
