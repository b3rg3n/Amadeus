import type { SkillSummary, SkillsSnapshot } from '../../shared/skills';

function formatTokens(tokens: number): string {
  return tokens >= 1000 ? `~${(tokens / 1000).toFixed(1)}k` : `~${tokens}`;
}

export function matchingSlashSkills(draft: string, skills: SkillSummary[]): SkillSummary[] {
  const match = draft.match(/^\/([a-z0-9-]*)$/i);
  if (!match) return [];
  const query = match[1].toLowerCase();
  return skills
    .filter((skill) => skill.installed && skill.enabled)
    .filter((skill) => !query || [skill.id, skill.name, skill.title, skill.summaryRu ?? '', skill.description]
      .join(' ')
      .toLowerCase()
      .includes(query))
    .slice(0, 8);
}

export function SkillSlashMenu({
  items,
  activeIndex,
  onHover,
  onSelect,
}: {
  items: SkillSummary[];
  activeIndex: number;
  onHover: (index: number) => void;
  onSelect: (skill: SkillSummary) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="skill-slash-menu" role="listbox" aria-label="Скиллы для вызова">
      {items.map((skill, index) => (
        <button
          key={skill.id}
          type="button"
          role="option"
          aria-selected={index === activeIndex}
          className="skill-slash-option"
          onMouseEnter={() => onHover(index)}
          onMouseDown={(event) => {
            event.preventDefault();
            onSelect(skill);
          }}
        >
          <span className="skill-slash-head">
            <code>/{skill.id}</code>
            <span className="skill-slash-title">{skill.title}</span>
            <span className="skill-slash-tokens">{formatTokens(skill.tokenEstimate)} ток.</span>
          </span>
          <span className="skill-slash-desc">{skill.summaryRu || skill.description}</span>
        </button>
      ))}
    </div>
  );
}

export function PinnedSkillChips({
  skills,
  pinnedIds,
  onUnpin,
}: {
  skills: SkillSummary[];
  pinnedIds: string[];
  onUnpin: (id: string) => void;
}) {
  if (!pinnedIds.length) return null;
  return (
    <div className="pinned-skill-chips" role="list" aria-label="Закреплённые скиллы">
      {pinnedIds.map((id) => {
        const skill = skills.find((item) => item.id === id);
        return (
          <span key={id} className="pinned-skill-chip" role="listitem">
            <code>/{id}</code>
            {skill && <span className="pinned-skill-tokens">{formatTokens(skill.tokenEstimate)}</span>}
            <button type="button" aria-label={`Снять скилл ${id}`} onClick={() => onUnpin(id)}>×</button>
          </span>
        );
      })}
    </div>
  );
}

export function ComposerSkillsPopover({
  snapshot,
  pinnedIds,
  projectRulesEnabled,
  disabled,
  onToggleSkill,
  onTogglePin,
  onToggleProjectRules,
  onOpenMarketplace,
}: {
  snapshot: SkillsSnapshot | null;
  pinnedIds: string[];
  projectRulesEnabled: boolean;
  disabled: boolean;
  onToggleSkill: (id: string, enabled: boolean) => Promise<void>;
  onTogglePin: (id: string) => void;
  onToggleProjectRules: (enabled: boolean) => Promise<void>;
  onOpenMarketplace: () => void;
}) {
  const installed = (snapshot?.skills ?? []).filter((skill) => skill.installed);
  const enabledCount = installed.filter((skill) => skill.enabled).length;
  const rules = snapshot?.projectRules;
  const hasBadge = enabledCount > 0 || pinnedIds.length > 0;

  return (
    <>
      <button
        type="button"
        className="composer-tune-trigger composer-skills-trigger"
        popoverTarget="composer-skills-popover"
        aria-label="Скиллы"
        title="Скиллы и правила проекта"
        data-active={hasBadge || undefined}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z" />
          <path d="M19 16l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
        </svg>
        {hasBadge && <span className="composer-skills-count" data-pinned={pinnedIds.length > 0 || undefined}>{enabledCount}</span>}
      </button>
      <div id="composer-skills-popover" className="composer-tune-popover composer-skills-popover" popover="auto" aria-label="Скиллы">
        <div className="composer-skills-head">
          <span className="tune-title">Скиллы</span>
          <button
            type="button"
            className="composer-skills-link"
            onClick={() => {
              document.getElementById('composer-skills-popover')?.hidePopover();
              onOpenMarketplace();
            }}
          >
            Маркетплейс
          </button>
        </div>

        {rules?.hasProject && Boolean(rules.fileName || rules.nested.length || rules.partial) && (
          <label className="composer-skills-rules">
            <input
              type="checkbox"
              checked={projectRulesEnabled}
              disabled={disabled}
              onChange={(event) => void onToggleProjectRules(event.currentTarget.checked)}
            />
            <span>
              {rules.fileName ? <><code>{rules.fileName}</code> ({formatTokens(rules.tokenEstimate)} ток.)</> : 'Правила проекта'}
              {rules.nested.length > 0 && ` · вложенных: ${rules.nested.length}${rules.partial ? '+' : ''}`}
            </span>
          </label>
        )}

        {installed.length === 0 ? (
          <p className="composer-skills-empty">Нет установленных скиллов. Откройте маркетплейс, чтобы добавить проверенные скиллы Anthropic, OpenAI и Gemini.</p>
        ) : (
          <ul className="composer-skills-list">
            {installed.map((skill) => {
              const pinned = pinnedIds.includes(skill.id);
              return (
                <li key={skill.id} className="composer-skills-item">
                  <label className="composer-skills-toggle">
                    <input
                      type="checkbox"
                      checked={skill.enabled}
                      disabled={disabled}
                      onChange={(event) => void onToggleSkill(skill.id, event.currentTarget.checked)}
                    />
                    <span className="composer-skills-item-text">
                      <strong>{skill.title}</strong>
                      <small><code>/{skill.id}</code> · {formatTokens(skill.tokenEstimate)}</small>
                    </span>
                  </label>
                  <button
                    type="button"
                    className="composer-pin-button"
                    aria-pressed={pinned}
                    disabled={disabled || !skill.enabled || (!pinned && pinnedIds.length >= 5)}
                    title={pinned ? 'Открепить от чата' : 'Закрепить в этом чате (подставлять полный текст)'}
                    onClick={() => onTogglePin(skill.id)}
                  >
                    {pinned ? 'Закреплён' : 'Закрепить'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
