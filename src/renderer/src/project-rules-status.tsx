import type { ProjectRulesInfo } from '../../shared/skills';
import './project-rules-status.css';

export function ProjectRulesStatus({ rules }: { rules?: ProjectRulesInfo }) {
  if (!rules?.hasProject) return <p className="skills-rules-status">Откройте папку проекта для поиска правил.</p>;
  return (
    <div className="skills-rules-status project-rules-status">
      {rules.fileName && <div>
        <code>{rules.fileName}</code> · {rules.enabled ? 'при каждом запросе' : 'выключено'} · ≈{rules.tokenEstimate} ток.
        {rules.truncated && ' · обрезан по лимиту'}
      </div>}
      {!rules.fileName && !rules.nested.length && 'Файлы AGENTS.md и CLAUDE.md не найдены.'}
      {rules.nested.length > 0 && <details open={rules.nested.length <= 5}>
        <summary>Вложенные правила ({rules.nested.length}) · {rules.enabled ? 'при обращении к папке агентом' : 'выключены'}</summary>
        {rules.nested.map(path => <div key={path}><code>{path}</code></div>)}
      </details>}
      {rules.partial && <div>Список неполный. При работе с файлами агент проверит их родительские папки.</div>}
    </div>
  );
}
