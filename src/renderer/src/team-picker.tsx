import { useState } from 'react';
import { roles, roleNames, type Assignments, type Settings, type TeamRole } from '../../shared/settings';
import type { ConnectionProfile } from '../../shared/connections';
import { allowsProjectTools } from '../../shared/model-catalog';
import './team-picker.css';

interface Props {
  settings: Settings;
  connections: ConnectionProfile[];
  disabled: boolean;
  save(next: Settings): Promise<void>;
  manage?: boolean;
}

export function TeamPicker({ settings, connections, disabled, save, manage }: Props) {
  const teams = settings.teams ?? [];
  const initial = manage ? undefined : settings.activeTeam;
  const [selected, setSelected] = useState(initial?.name ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [draft, setDraft] = useState<Assignments>(initial?.assignments ?? {});
  const [catalogs, setCatalogs] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const active = settings.activeTeam;
  const custom = 'Свои назначения';
  const title = name.trim();
  const empty = !Object.keys(draft).length;
  const invalid = Object.values(draft).some(item => !item?.model || !connections.some(c => c.id === item.provider && !c.unavailable));

  function choose(id: string) {
    const team = teams.find(t => t.name === id);
    setSelected(id);
    setName(id);
    setDraft(team?.assignments ?? {});
    setError('');
  }

  async function load(row: ConnectionProfile) {
    const id = row.id;
    if (!id || catalogs[id]?.length) return;
    setLoading(true);
    setError('');
    try {
      const result = await window.amadeus.providerModels(id);
      const models = result.ok ? result.models.filter(m => allowsProjectTools(m, row.fields === 'local')).map(m => m.id) : [];
      setCatalogs(prev => ({ ...prev, [id]: models }));
      if (!models.length) setError('Нет доступных моделей с инструментами. Проверьте подключение.');
    } catch { setError('Не удалось загрузить модели.'); }
    finally { setLoading(false); }
  }

  function change(role: TeamRole, provider: string, model: string) {
    const next = { ...draft };
    if (provider) next[role] = { provider, model };
    else delete next[role];
    setDraft(next);
    if (!manage) setSelected(custom);
  }

  async function commit(remove: boolean) {
    const next = { name: manage ? title : selected || custom, assignments: draft };
    const rest = teams.filter(t => t.name !== selected);
    const saved = remove ? undefined : next;
    try {
      await save(manage ? { ...settings, teams: saved ? [...rest, saved] : rest,
        activeTeam: active?.name === selected ? saved : active }
        : { ...settings, activeTeam: empty ? undefined : next });
      setError('');
    } catch { setError('Не удалось сохранить назначения.'); }
  }

  return <fieldset className="team-picker" disabled={disabled || loading}>
    <legend>{manage ? 'Команды субагентов' : `Команда: ${active?.name ?? 'По умолчанию'}`}</legend>
    <select aria-label="Команда" value={selected} onChange={e => choose(e.target.value)}>
      <option value="">{manage ? 'Новая команда' : 'По умолчанию'}</option>
      {selected === custom && <option disabled>{custom}</option>}
      {teams.map(t => <option key={t.name}>{t.name}</option>)}
    </select>
    {manage && <input aria-label="Название команды" placeholder="Название команды" maxLength={64} value={name} onChange={e => setName(e.target.value)} />}
    <small>Для всех чатов в режиме «Агент» без Computer Use. Назначения обязательны. Провайдеры получат задания, контекст и результаты инструментов. Терминал может изменять файлы.</small>
    {!settings.subagentsEnabled && <strong>Субагенты выключены в дополнительных настройках.</strong>}
    {roles.map(role => {
      const item = draft[role];
      const row = connections.find(c => c.id === item?.provider);
      const ids = item && catalogs[item.provider];
      return <div key={role}>
        <span>{roleNames[role]}</span>
        <select aria-label={`${roleNames[role]}: провайдер`} value={item?.provider ?? ''} onChange={e => {
          const id = e.target.value;
          change(role, id, '');
          const profile = connections.find(c => c.id === id);
          if (profile) void load(profile);
        }}>
          <option value="">Как обычно</option>
          {item && !row && <option disabled value={item.provider}>Недоступно</option>}
          {connections.map(c => c.id && <option key={c.slot} value={c.id} disabled={c.unavailable}>{c.name}</option>)}
        </select>
        {item && (ids?.length ? <select aria-label={`${roleNames[role]}: модель`} value={item.model}
          onChange={e => change(role, item.provider, e.target.value)}>
          <option value="" disabled>Выберите модель</option>
          {item.model && !ids.includes(item.model) && <option disabled>{item.model}</option>}
          {ids.map(id => <option key={id}>{id}</option>)}
        </select> : <button type="button" title={item.model} disabled={!row || row.unavailable} onClick={() => row && void load(row)}>{item.model || 'Загрузить модели'} ▾</button>)}
      </div>;
    })}
    {loading && <small>Загрузка моделей…</small>}
    {error && <small role="alert">{error}</small>}
    <button type="button" disabled={invalid || (manage && (!title || empty || title === custom || teams.some(t => t.name === title && title !== selected)))}
      onClick={() => void commit(false)}>{manage ? 'Сохранить команду' : 'Применить'}</button>
    {manage && selected && <button type="button" onClick={() => void commit(true)}>Удалить команду</button>}
  </fieldset>;
}
