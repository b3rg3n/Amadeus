import { useState } from 'react';
import type { Project } from '../../shared/workspace';
import type { CloudProject } from '../../shared/account-data';

type Notes = NonNullable<Project['memory']>;
type Link = { id: string; title: string };
export function CloudNotes({ owner, project, memory, edit, links, catalog }: {
  owner: string; project: Project; memory: Notes; edit: (m: Notes) => void; links: Link[]; catalog: Link[];
}) {
  const key = `project-link:${owner}:${project.id}`;
  const [bound, bind] = useState(localStorage.getItem(key) ?? '');
  const [list, setList] = useState<{ id: string; name: string }[]>();
  const [remote, setRemote] = useState<CloudProject>();
  const [name, rename] = useState(project.name.slice(0,120));
  const [chats, select] = useState<string[]>([]);
  const [busy, wait] = useState(false);
  const [message, notify] = useState('');
  const [creating, create] = useState(false);
  function link(id: string) {
    if (id) localStorage.setItem(key, id); else localStorage.removeItem(key);
    bind(id);
  }
  async function request(id?: string, save = false) {
    wait(true); notify('');
    try {
      const { architecture, conventions, progress, plans } = memory;
      const value = save ? { name, chats, architecture, conventions, progress, plans, revision: remote?.revision ?? null } : undefined;
      const result = await window.amadeus.account({ action: 'data', owner, request: { op: 'projects', owner, id, value } });
      if (result.sync?.owner !== owner || !result.data) throw Error(result.message || 'Нет доступа');
      if (result.data.projects) {
        setList(result.data.projects); setRemote(undefined); create(false); return;
      }
      const p = result.data.project;
      if (!p || (id && p.id !== id)) throw Error('Проверь ответ сервера');
      setRemote(p); rename(p.name); select(p.chats); create(false);
      if (save) { link(p.id); notify('Записано в аккаунт. Чтобы сохранить редактор на устройстве, нажми «Сохранить».'); }
    } catch (e) { notify(e instanceof Error ? e.message : 'Ошибка обмена'); }
    finally { wait(false); }
  }
  const choices = new Map(links.map(l => [l.id, l.title]));
  for (const id of remote?.chats ?? []) choices.set(id, catalog.find(c => c.id === id)?.title ?? `Чат ${id}`);
  return <details><summary>Облачный проект · {bound ? 'папка связана' : 'без привязки'}</summary>
    <fieldset disabled={busy} style={{ minWidth: 0, display: 'grid', gap: 6 }}>
      <small>Обмен вручную. В аккаунт отправляются название, четыре поля редактора и выбранные ссылки на уже синхронизированные чаты. Файлы и путь не отправляются.</small>
      {bound && <><button type="button" onClick={() => void request(bound)}>Сверить со связанным проектом</button>
        <button type="button" onClick={() => { link(''); setRemote(undefined); notify('Привязка удалена только здесь.'); }}>Отвязать папку</button></>}
      <button type="button" onClick={() => void request()}>Список проектов аккаунта</button>
      {list && <select value={remote?.id ?? ''} onChange={e => { if (e.target.value) void request(e.target.value); }}>
        <option value="">Выбрать для сравнения…</option>
        {list.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>}
      {!bound && <button type="button" onClick={() => { setRemote(undefined); create(true); select([]); rename(project.name.slice(0,120)); notify(''); }}>Новый проект…</button>}
      {remote && <><strong>{remote.name}</strong>
        <pre style={{whiteSpace:'pre-wrap', overflowWrap:'anywhere', maxHeight:200, overflow:'auto'}}>{[remote.architecture, remote.conventions, remote.progress, remote.plans].join('\n────\n')}</pre>
        {bound !== remote.id && !bound && <button type="button" onClick={() => link(remote.id)}>Связать с этой папкой</button>}
        <button type="button" onClick={() => edit({ enabled: memory.enabled, architecture: remote.architecture, conventions: remote.conventions, progress: remote.progress, plans: remote.plans })}>Подставить в редактор вместо текущих заметок</button></>}
      {(creating || (remote && remote.id === bound)) && <>
        <label>Название в аккаунте<input maxLength={120} value={name} onChange={e => rename(e.target.value)} /></label>
        <details><summary>Связанные чаты ({chats.length})</summary>
          {[...choices].map(([id,title]) => <label key={id} style={{display:'block'}}><input style={{width:'auto'}} type="checkbox" checked={chats.includes(id)} onChange={e => select(e.target.checked ? [...chats,id] : chats.filter(c => c !== id))}/>{title}</label>)}
        </details>
        <button type="button" disabled={!name.trim() || chats.length > 500} onClick={() => {
          if (window.confirm(`Отправить четыре поля редактора и ссылки (${chats.length}) в «${name}»? ${remote ? 'Содержимое проекта в аккаунте будет заменено.' : 'Будет создана привязка папки.'}`)) void request(remote?.id,true);
        }}>{remote ? 'Заменить в аккаунте…' : 'Создать в аккаунте…'}</button>
      </>}
      <small role="status">{busy ? 'Обмен…' : message}</small>
    </fieldset>
  </details>;
}
