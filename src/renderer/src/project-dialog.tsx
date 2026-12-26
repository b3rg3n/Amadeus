import { ProjectAnalysis } from './project-analysis';
import { CloudNotes } from './cloud-project';
import { useState } from 'react';
import type { Project, ProjectChange } from '../../shared/workspace';
import { Dialog } from './dialog';

const fields = [
  ['architecture', 'Архитектура', 'Стек, модули, точки входа'],
  ['conventions', 'Договорённости', 'Стиль кода, проверки, особенности сборки'],
  ['progress', 'Текущее состояние', 'Что готово и на чём остановились'],
  ['plans', 'Планы', 'Следующие задачи и открытые вопросы'],
] as const;

export function ProjectDialog({ project, sessions, destination, owner, links, catalog, action, busy, error, close, save }: {
  sessions: import('../../shared/workspace').Session[]; destination: import('../../shared/project-summary').Destination;
  owner?: string; links: {id:string; title:string}[]; catalog: {id:string; title:string}[];
  project: Project; action: ProjectChange['action']; busy: boolean; error: string;
  close: () => void; save: (input: ProjectChange) => Promise<boolean>;
}) {
  const [memory, setMemory] = useState(project.memory ?? {
    enabled: false, architecture: '', conventions: '', progress: '', plans: '',
  });
  const hide = action === 'hide';
  return <Dialog id="project-dialog" labelledBy="project-title" open onCancel={() => { if (!busy) close(); }}>
    <form className="session-dialog-form" onSubmit={event => {
      event.preventDefault();
      if (busy) return;
      const projectId = project.id;
      void save(hide ? { action: 'hide', projectId } : { action: 'memory', projectId, memory })
        .then(ok => { if (ok) close(); });
    }}>
      <h2 id="project-title">{hide ? 'Убрать проект из списка?' : 'Память проекта'}</h2>
      <strong style={{ overflowWrap: 'anywhere' }}>{project.path}</strong>
      {hide ? <p>Папка и файлы на диске останутся на месте. Открой эту папку снова, чтобы вернуть сессии и память проекта.</p> : <>
        <label><input style={{ display: 'inline', width: 'auto' }} type="checkbox" checked={memory.enabled}
          onChange={e => setMemory({ ...memory, enabled: e.target.checked })} /> Использовать в режиме «Агент»</label>
        <small>Кнопка «Сохранить» записывает заметки на этом устройстве, отдельно от памяти аккаунта. Если включено, они отправляются выбранной модели в каждой сессии агента этой папки, даже без входа. Не добавляй секреты.</small>
        {owner && <CloudNotes owner={owner} links={links} catalog={catalog} memory={memory} edit={setMemory} project={project} />}
        <ProjectAnalysis key={JSON.stringify([owner, project.id, destination.providerId, destination.target])} projectId={project.id} sessions={sessions} destination={destination} memory={memory} apply={draft => setMemory({ ...draft, enabled: memory.enabled })} />
        {!!project.versions?.length && <details><summary>Предыдущие заметки на устройстве</summary>
          {project.versions.map(v => <button type="button" key={v.at} onClick={() => setMemory({ ...v.notes, enabled: memory.enabled })}>В редактор · {new Date(v.at).toLocaleString()}</button>)}
        </details>}
        {fields.map(([key, title, placeholder]) => <label key={key}>{title} · {memory[key].length}/2048
          <textarea rows={3} maxLength={2048} placeholder={placeholder} value={memory[key]}
            onChange={e => setMemory({ ...memory, [key]: e.target.value })} />
        </label>)}
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="appearance-actions">
        <button type="button" disabled={busy} onClick={close}>Отмена</button>
        <button type="submit" className="accent-button" disabled={busy}>{hide ? 'Убрать из списка' : 'Сохранить'}</button>
      </div>
    </form>
  </Dialog>;
}
