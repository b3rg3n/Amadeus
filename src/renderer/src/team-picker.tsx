import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { roles, roleNames, type Assignments, type Settings, type TeamRole } from '../../shared/settings';
import type { ConnectionProfile } from '../../shared/connections';
import { allowsProjectTools } from '../../shared/model-catalog';
import { filterTeamModels } from './team-model-search';
import './team-picker.css';

interface ModelOption {
  id: string;
  name?: string;
}

interface Props {
  settings: Settings;
  connections: ConnectionProfile[];
  disabled: boolean;
  save(next: Settings): Promise<void>;
  manage?: boolean;
}

interface ModelMenuProps {
  label: string;
  model: string;
  options: ModelOption[];
  disabled: boolean;
  onSelect(id: string): void;
}

const menuMargin = 8;

function placeMenu(element: HTMLDivElement) {
  const trigger = element.previousElementSibling;
  if (!(trigger instanceof HTMLElement)) return;
  const rect = trigger.getBoundingClientRect();
  const width = Math.min(Math.max(rect.width, 240), window.innerWidth - menuMargin * 2);
  const left = Math.max(menuMargin, Math.min(rect.left, window.innerWidth - width - menuMargin));
  const below = Math.max(window.innerHeight - rect.bottom - menuMargin, 0);
  const above = Math.max(rect.top - menuMargin, 0);
  const openUp = above > below;
  const maxHeight = Math.max(Math.min(340, openUp ? above : below), 0);
  element.style.setProperty('--team-picker-menu-width', `${width}px`);
  element.style.setProperty('--team-picker-menu-left', `${left}px`);
  element.style.setProperty('--team-picker-menu-max-height', `${maxHeight}px`);
  element.style.setProperty('--team-picker-menu-top', openUp ? 'auto' : `${rect.bottom + 4}px`);
  element.style.setProperty('--team-picker-menu-bottom', openUp ? `${window.innerHeight - rect.top + 4}px` : 'auto');
}

function ModelMenu({ label, model, options, disabled, onSelect }: ModelMenuProps) {
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const visible = useMemo(() => filterTeamModels(options, query), [options, query]);

  useEffect(() => {
    const element = menu.current;
    if (!element) return;
    const reposition = (event?: Event) => {
      if (!element?.matches(':popover-open')) return;
      if (event?.target instanceof Node && element.contains(event.target)) return;
      placeMenu(element);
    };
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, []);

  return <span className="team-picker-model">
    <button type="button" className="team-picker-model-trigger" popoverTarget={menuId}
      aria-label={`${label}: ${model || 'не выбрана'}`} title={model || 'Выберите модель'} disabled={disabled}>
      <span>{model || 'Выберите модель'}</span>
      <span className="team-picker-arrow" aria-hidden="true" />
    </button>
    <div ref={menu} id={menuId} className="team-picker-models" popover="auto"
      onToggle={event => {
        const element = event.currentTarget;
        setQuery('');
        if (element.matches(':popover-open')) placeMenu(element);
      }}
      onKeyDown={event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.team-picker-choice'));
        const index = items.indexOf(event.target as HTMLButtonElement);
        if (index === -1) items[event.key === 'ArrowDown' ? 0 : items.length - 1]?.focus();
        else if (index === 0 && event.key === 'ArrowUp') event.currentTarget.querySelector('input')?.focus();
        else items[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
      }}>
      <input type="search" autoFocus aria-label={`${label}: поиск по названию или ID`} placeholder="Поиск по названию или ID…"
        value={query} onChange={event => setQuery(event.currentTarget.value)} onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (!query.trim().length) return;
          const first = event.currentTarget.closest('.team-picker-models')?.querySelector<HTMLButtonElement>('.team-picker-choice:not(:disabled)');
          if (!first) return;
          menu.current?.hidePopover();
          first.click();
        }} />
      <div className="team-picker-model-results" role="listbox" aria-label={`${label}: модели`}>
        {visible.map(item => <button key={item.id} type="button" role="option" className="team-picker-choice"
          aria-selected={item.id === model} title={item.name ? `${item.name} — ${item.id}` : item.id}
          disabled={disabled} onClick={() => { menu.current?.hidePopover(); onSelect(item.id); }}>
          {item.id === model ? '✓ ' : ''}{item.id}
        </button>)}
        {!visible.length && <div className="team-picker-empty" role="status">Модели не найдены</div>}
      </div>
    </div>
  </span>;
}

export function TeamPicker({ settings, connections, disabled, save, manage }: Props) {
  const teams = settings.teams ?? [];
  const initial = manage ? undefined : settings.activeTeam;
  const [selected, setSelected] = useState(initial?.name ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [draft, setDraft] = useState<Assignments>(initial?.assignments ?? {});
  const [catalogs, setCatalogs] = useState<Record<string, ModelOption[]>>({});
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
      const models = result.ok
        ? result.models.filter(m => allowsProjectTools(m, row.fields === 'local')).map(m => ({ id: m.id, name: m.name }))
        : [];
      setCatalogs(prev => ({ ...prev, [id]: models }));
      if (!models.length) setError('Нет доступных моделей с инструментами. Проверьте подключение.');
    } catch { setError('Не удалось загрузить модели.'); }
    finally { setLoading(false); }
  }

  function change(role: TeamRole, provider: string, model: string) {
    const next = { ...draft };
    if (provider) next[role] = { ...next[role], provider, model, fallbackModel: next[role]?.provider === provider ? next[role]?.fallbackModel : undefined };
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
    <span className="team-picker-select">
      <select aria-label="Команда" value={selected} title={selected || (manage ? 'Новая команда' : 'По умолчанию')}
        onChange={e => choose(e.target.value)}>
        <option value="">{manage ? 'Новая команда' : 'По умолчанию'}</option>
        {selected === custom && <option disabled>{custom}</option>}
        {teams.map(t => <option key={t.name}>{t.name}</option>)}
      </select>
    </span>
    {manage && <input aria-label="Название команды" placeholder="Название команды" maxLength={64} value={name} onChange={e => setName(e.target.value)} />}
    <small>Для всех чатов в режиме «Агент» без Computer Use. Назначения обязательны. Провайдеры получат задания, контекст и результаты инструментов. Терминал может изменять файлы.</small>
    {!settings.subagentsEnabled && <strong>Субагенты выключены в дополнительных настройках.</strong>}
    {roles.map(role => {
      const item = draft[role];
      const row = connections.find(c => c.id === item?.provider);
      const options = item ? catalogs[item.provider] : undefined;
      return <div key={role}>
        <span className="team-picker-role">{roleNames[role]}</span>
        <span className="team-picker-select">
          <select aria-label={`${roleNames[role]}: провайдер`} value={item?.provider ?? ''} title={row?.name ?? item?.provider ?? 'Как обычно'}
            onChange={e => {
              const id = e.target.value;
              change(role, id, '');
              const profile = connections.find(c => c.id === id);
              if (profile) void load(profile);
            }}>
            <option value="">Как обычно</option>
            {item && !row && <option disabled value={item.provider}>Недоступно</option>}
            {connections.map(c => c.id && <option key={c.slot} value={c.id} disabled={c.unavailable}>{c.name}</option>)}
          </select>
        </span>
        {item && (options?.length
          ? <ModelMenu label={`${roleNames[role]}: модель`} model={item.model} options={options}
            disabled={loading} onSelect={id => change(role, item.provider, id)} />
          : <button type="button" className="team-picker-model-trigger" title={item.model || 'Загрузить модели'}
            disabled={!row || row.unavailable} onClick={() => row && void load(row)}>
            <span>{item.model || 'Загрузить модели'}</span>
            <span className="team-picker-arrow" aria-hidden="true" />
          </button>)}
        {item && <details className="team-role-options"><summary>Лимиты и резерв</summary><label>Резерв у того же провайдера<input type="text" placeholder="ID модели" maxLength={1024} value={item.fallbackModel ?? ''} onChange={e=>{setDraft({...draft,[role]:{...item,fallbackModel:e.target.value.trim() || undefined}});if(!manage)setSelected(custom);}} /></label>{(['maxRounds', 'maxTools'] as const).map(k => <label key={k}>{k === 'maxRounds' ? 'Раунды' : 'Инструменты'}<input type="number" min={1} max={k === 'maxRounds' ? 40 : 80} value={item[k] ?? ''} placeholder={k === 'maxRounds' ? '12' : '24'} onChange={e => { setDraft({ ...draft, [role]: { ...item, [k]: e.target.value ? Math.min(k === 'maxRounds' ? 40 : 80, Math.max(1, Math.floor(Number(e.target.value)))) : undefined } }); if (!manage) setSelected(custom); }} /></label>)}</details>}
      </div>;
    })}
    {loading && <small>Загрузка моделей…</small>}
    {error && <small role="alert">{error}</small>}
    <button type="button" disabled={invalid || (manage && (!title || empty || title === custom || teams.some(t => t.name === title && title !== selected)))}
      onClick={() => void commit(false)}>{manage ? 'Сохранить команду' : 'Применить'}</button>
    {manage && selected && <button type="button" onClick={() => void commit(true)}>Удалить команду</button>}
  </fieldset>;
}
