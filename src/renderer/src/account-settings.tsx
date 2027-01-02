import { MediaSettings } from './media-settings';
import { useEffect, useRef, useState } from 'react';
import type { Session } from '../../shared/workspace';
import { ServerData, type TransferProps } from './server-data';
import type { AccountCommand, AccountState } from '../../shared/account';

import { AvatarEditor } from './avatar';

import { HistoryMemory, type HistoryTarget } from './history-memory';

export function AccountSettings({ recovery, onUser, chats, destination, ...props }: TransferProps & { recovery?: React.ReactNode; destination: HistoryTarget; chats: Session[]; onUser: (state: AccountState) => void }) {
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const [plan, setPlan] = useState<{ owner: string; items: { id: string; last: string; title: string }[] }>();
  const [progress, setProgress] = useState<string>();
  const [summary, setSummary] = useState<string>();

  function prepare(owner: string) {
    const items = chats.flatMap(({ id, title, turns }) => {
      const last = turns.filter(t => t.status !== 'running').at(-1)?.runId;
      return last ? [{ id, title, last }] : [];
    });
    setSummary(items.length ? undefined : 'Нет чатов для отправки.');
    setPlan(items.length ? { owner, items } : undefined);
  }

  async function sendAll({ owner, items }: NonNullable<typeof plan>) {
    stop.current = false;
    setBusy(true);
    setPlan(undefined);
    setConfirm(undefined);
    const failed: string[] = [];
    let saved = 0;
    let reason = '';
    try {
      for (const [i, { id, last, title }] of items.entries()) {
        if (stop.current) { reason = 'Остановлено.'; break; }
        setProgress(`Синхронизация: ${i + 1} из ${items.length}`);
        const result = await window.amadeus.account({ action: 'batch-upload', owner, id, last });
        setState(result);
        onUser(result);
        if (!result.batchResult) { reason = result.message ?? 'Синхронизация прервана.'; break; }
        if (result.batchResult === 'saved') saved++;
        else {
          const why = { conflict: 'конфликт', changed: 'изменён или недоступен', invalid: 'формат или размер' };
          failed.push(`${title} (${result.message ?? why[result.batchResult]})`);
        }
      }
    } catch { reason = 'Ошибка связи с приложением.'; }
    finally {
      setSummary(`Синхронизировано: ${saved} из ${items.length}. ${reason} ${failed.length ? 'Пропущены: ' + failed.join(', ') : ''}`);
      setProgress(undefined);
      setBusy(false);
    }
  }
  const [state, setState] = useState<AccountState>();
  const [busy, setBusy] = useState(true);
  const [register, setRegister] = useState(false);
  const [confirm, setConfirm] = useState<'logout-all' | 'forget'>();
  async function run(command: AccountCommand) {
    setBusy(true);
    setConfirm(undefined);
    try {
      const result = await window.amadeus.account(command);
      const { data, ...account } = result;
      setState(account);
      onUser(account);
      if (result.signedIn) setRegister(false);
      return data;
    } catch {
      setState(prev => ({ signedIn: false, ...prev, message: 'Ошибка связи с приложением.' }));
    } finally { setBusy(false); }
  }
  useEffect(() => { void run({ action: 'me' }); }, []);
  const user = state?.user;
  return <>
    {progress && <div><p role="status">{progress}</p>
      <button type="button" onClick={() => { stop.current = true; }}>Остановить после текущего чата</button></div>}
    <fieldset disabled={busy} className="settings-api-card account-card">
    {user && <AvatarEditor user={user} save={pixels => void run({ action: 'avatar', pixels })} />}
    <p role="status">{busy ? 'Подключение…' : state?.message}</p>
    {state && !state.signedIn && <>
      <p>Вход нужен только для серверных функций. Чаты и проекты доступны без аккаунта.</p>
      <form key={String(register)} onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const email = String(data.get('email'));
        const password = String(data.get('password'));
        void run(register ? { action: 'register', email, password, name: String(data.get('name')) }
          : { action: 'login', email, password });
      }}>
        {register && <label>Имя<input required name="name" maxLength={80} /></label>}
        <label>Почта<input required name="email" type="email" maxLength={254} autoComplete="username" /></label>
        <label>Пароль · от 12 символов<input required name="password" type="password" minLength={12} maxLength={256}
          autoComplete={register ? 'new-password' : 'current-password'} /></label>
        <div><button>{register ? 'Создать аккаунт' : 'Войти'}</button>
          <button type="button" onClick={() => { setRegister(!register); setState({ signedIn: false }); }}>
            {register ? 'Уже есть аккаунт' : 'Регистрация'}</button></div>
      </form>
    </>}
    {state?.signedIn && <>
      {user && <>
        <p><b>{user.name}</b> · {user.email}{user.isAdmin && ' · Администратор'}</p>
        {state.sync && state.memory && <section className="pref-group">
          <h3>Профиль и память</h3>
          <label><input type="checkbox" checked={!!state.memory.promptEnabled}
          onChange={e => void run({ action: 'prompt', owner: state.sync!.owner, enabled: e.currentTarget.checked })} />
          Передавать системный промпт профиля провайдеру в «Чате» и «Агенте» на этом устройстве</label>

          <label>Память в чатах на этом устройстве
            <select value={state.memory.smart ? 'smart' : state.memory.enabled ? 'manual' : 'off'}
              onChange={({ currentTarget: { value } }) => void run({ action: 'memory', owner: state.sync!.owner,
                enabled: value !== 'off', smart: value === 'smart' })}>
              <option value="off">Выключена</option>
              <option value="manual">Ручная</option>
              <option value="smart">Умная</option>
            </select>
          </label>
          <p>При включённой памяти факты передаются провайдеру во всех проектах. В «Чате» и «Агенте» умная память может отправить отдельный платный запрос к фоновой модели, кроме случаев, когда выбран OpenCode Go.</p>
          <details><summary>Что передаётся и как изменить факты</summary>
            <p>В ручном и умном режимах факты передаются провайдеру в «Чате» и «Агенте» во всех проектах. Факты не дают агенту разрешений на действия. В профиль помещается до 500 фактов. На запрос — до 8192 символов JSON, в первую очередь факты со словами из сообщения. Редактор: «Данные на сервере» → «Профиль и память».</p>
            <p>В «Чате» и «Агенте», кроме OpenCode Go, умная память отправляет фоновой модели того же провайдера исходный текст последнего сообщения пользователя (до 4096 символов) и названия существующих фактов. Это отдельный запрос, который может быть платным. Предложенный факт сохраняется только после вашего подтверждения.</p>
          </details>
          {state.memory.error && <p role="alert">{state.memory.error}</p>}
          {state.memory.smart && !state.memory.error ? <HistoryMemory key={JSON.stringify([state.sync.owner, destination])}
            sync={state.sync} chats={chats} destination={destination} update={next => { setState(next); onUser(next); }} />
            : <button type="button" disabled>Сформировать память из истории · нужна умная память</button>}
        </section>}
        {state.sync && <section className="pref-group">
          <h3>Синхронизация</h3>
          <label className="sync-toggle"><input type="checkbox" checked={state.sync.enabled}
            onChange={e => void run({ action: 'auto-sync', enabled: e.currentTarget.checked })} />
            Автосинхронизация чатов на этом устройстве</label>
          <p>В облако уходят название, текст чата (включая частичные ответы и фрагменты файлов), ID запуска, модели и провайдера. Вложения и журнал — по разрешениям ниже.</p>
          {state.sync.enabled && recovery}
          {state.mediaConsent && <MediaSettings key={state.sync.owner} owner={state.sync.owner} consent={state.mediaConsent} run={run} current={props.current?.id} />}
          {plan && plan.owner === state.sync.owner ? <div>
            <p>Отправить в {user.email} чаты из всех проектов ({plan.items.length}), включая переписки без входа, при выключенной синхронизации и под другими аккаунтами на этом устройстве? Сохранятся также ошибки, отменённые и частичные ответы и все разрешённые вложения. Закрытие окна остановит очередь.</p>
            <button type="button" onClick={() => void sendAll(plan)}>Отправить все</button>
            <button type="button" onClick={() => setPlan(undefined)}>Отмена</button>
          </div> : <button type="button" onClick={() => prepare(state.sync!.owner)}>Синхронизировать все чаты</button>}
          {summary && <p role="status">{summary}</p>}
          {state.sync.enabled && props.current && state.sync.tracked[props.current.id] !== props.current.turns.filter(t => t.status !== 'running').at(-1)?.runId &&
            <p role="status">Текущий чат пока не синхронизируется.</p>}
          {!!state.sync.pending && <p role="status">Чатов в очереди: {state.sync.pending}. Повторим отправку автоматически. Отключение очистит очередь.</p>}
          {state.sync.error && <p role="alert">{state.sync.error}</p>}
        </section>}
        <section className="pref-group">
        <ServerData {...props} key={user.email} send={request => run({ action: 'data', request })}
          selection={state.sync && state.memory?.filter ? { filter: state.memory.filter, enabled: state.memory.enabled,
            update: filter => void run({ action: 'fact-filter', owner: state.sync!.owner, ...filter }) } : undefined} />
        </section>
        <section className="pref-group">
        <h3>Безопасность</h3>
        <button onClick={() => run({ action: 'sessions' })}>Активные сессии</button>
        {state.sessions?.map(s => <p key={s.createdAt}>
          {s.current ? 'Это устройство' : 'Другая сессия'} · {new Date(s.createdAt).toLocaleString()} — {new Date(s.expiresAt).toLocaleString()}
        </p>)}
        <details><summary>Сменить пароль</summary>
          <form onSubmit={e => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            e.currentTarget.reset();
            void run({ action: 'change-password', currentPassword: String(data.get('current')), newPassword: String(data.get('next')) });
          }}>
            <label>Текущий пароль<input required name="current" type="password" autoComplete="current-password" minLength={12} maxLength={256} /></label>
            <label>Новый пароль · от 12 символов<input required name="next" type="password" autoComplete="new-password" minLength={12} maxLength={256} /></label>
            <button>Сменить и выйти на всех устройствах</button>
          </form>
        </details>
        </section>
      </>}
      <div>
        {state.message && <button onClick={() => run({ action: 'me' })}>Повторить подключение</button>}
        <button onClick={() => run({ action: 'logout' })}>Выйти</button>
        <button onClick={() => setConfirm('logout-all')}>Выйти везде</button>
        {state.message && <button onClick={() => setConfirm('forget')}>Забыть на устройстве</button>}
      </div>
      {confirm && <div><p>{confirm === 'forget' ? 'Удалить локальные данные входа? На сервере сессия останется активной.' : 'Завершить все сессии?'}</p>
        <button onClick={() => run({ action: confirm })}>Подтвердить</button>
        <button onClick={() => setConfirm(undefined)}>Отмена</button></div>}
    </>}
  </fieldset></>;
}
