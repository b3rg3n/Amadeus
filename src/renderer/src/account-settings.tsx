import { useEffect, useState } from 'react';
import { ServerData, type TransferProps } from './server-data';
import type { AccountCommand, AccountState } from '../../shared/account';

import { AvatarEditor } from './avatar';

export function AccountSettings({ onUser, ...props }: TransferProps & { onUser: (user: AccountState['user']) => void }) {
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
      onUser(account.user);
      if (result.signedIn) setRegister(false);
      return data;
    } catch {
      setState(prev => ({ signedIn: false, ...prev, message: 'Ошибка связи с приложением.' }));
    } finally { setBusy(false); }
  }
  useEffect(() => { void run({ action: 'me' }); }, []);
  const user = state?.user;
  return <fieldset disabled={busy} className="settings-api-card account-card">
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
        {state.sync && <>
          <label className="sync-toggle"><input type="checkbox" checked={state.sync.enabled}
            onChange={e => void run({ action: 'auto-sync', enabled: e.currentTarget.checked })} />
            Автосинхронизация чатов на этом устройстве</label>
          <p>После каждого ответа в облако сохраняются название, текст диалога и ID запуска, модели и провайдера. В ответах могут быть фрагменты файлов. Вложения и журнал инструментов остаются на устройстве.</p>
          <p>Для старых чатов и переписок, продолженных без синхронизации, сначала сохрани чат вручную в разделе «Данные на сервере».</p>
          {state.sync.enabled && props.current && state.sync.tracked[props.current.id] !== props.current.turns.filter(t => t.status === 'done' && t.prompt.trim() && t.answer.trim()).at(-1)?.runId &&
            <p role="status">Текущий чат пока не синхронизируется.</p>}
          {!!state.sync.pending && <p role="status">Чатов в очереди: {state.sync.pending}. Повторим отправку автоматически. Отключение очистит очередь.</p>}
          {state.sync.error && <p role="alert">{state.sync.error}</p>}
        </>}
        <ServerData {...props} key={user.email} send={request => run({ action: 'data', request })} />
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
  </fieldset>;
}
