import { useMemo, useState } from 'react';
import {
  estimateTokens,
  slugifySkillId,
  type ImportPreviewResult,
  type SkillDetail,
  type SkillSummary,
  type SkillsSnapshot,
} from '../../shared/skills';
import { MessageMarkdown } from './message-markdown';

type SkillFilter = 'all' | 'installed' | 'anthropic' | 'openai' | 'gemini' | 'custom' | 'project';

const filterLabels: Record<SkillFilter, string> = {
  all: 'Все',
  installed: 'Установленные',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  gemini: 'Gemini',
  custom: 'Мои',
  project: 'Проект',
};

const vendorLabels: Record<SkillSummary['vendor'], string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  gemini: 'Gemini',
  custom: 'Свой',
  project: 'Проект',
};

const vendorInitials: Record<SkillSummary['vendor'], string> = {
  anthropic: 'An',
  openai: 'OA',
  gemini: 'Gm',
  custom: 'Св',
  project: 'Пр',
};

function formatTokens(tokens: number): string {
  if (tokens >= 1000) return `~${(tokens / 1000).toFixed(1)}k ток.`;
  return `~${tokens} ток.`;
}

interface CustomDraft {
  editingId?: string;
  id: string;
  title: string;
  description: string;
  body: string;
}

export function SkillsMarketplace({
  snapshot,
  loading,
  error,
  projectRulesEnabled,
  onToggleProjectRules,
  onSnapshot,
  onRefresh,
}: {
  snapshot: SkillsSnapshot | null;
  loading: boolean;
  error: string;
  projectRulesEnabled: boolean;
  onToggleProjectRules: (enabled: boolean) => Promise<void>;
  onSnapshot: (next: SkillsSnapshot) => void;
  onRefresh: () => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<SkillFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [localError, setLocalError] = useState('');
  const [details, setDetails] = useState<Record<string, SkillDetail>>({});
  const [loadingDetail, setLoadingDetail] = useState<Record<string, boolean>>({});
  const [urlOpen, setUrlOpen] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [previewId, setPreviewId] = useState('');
  const [previewTitle, setPreviewTitle] = useState('');
  const [customDraft, setCustomDraft] = useState<CustomDraft | null>(null);
  const [idTouched, setIdTouched] = useState(false);

  const skills = snapshot?.skills ?? [];
  const hasProjectSkills = skills.some((skill) => skill.vendor === 'project');

  const counts = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matches = (skill: SkillSummary) => {
      if (!query) return true;
      return [skill.id, skill.name, skill.title, skill.description, skill.summaryRu ?? '', ...skill.tags]
        .join(' ')
        .toLowerCase()
        .includes(query);
    };
    const matched = skills.filter(matches);
    return {
      all: matched.length,
      installed: matched.filter((s) => s.installed).length,
      anthropic: matched.filter((s) => s.vendor === 'anthropic').length,
      openai: matched.filter((s) => s.vendor === 'openai').length,
      gemini: matched.filter((s) => s.vendor === 'gemini').length,
      custom: matched.filter((s) => s.vendor === 'custom').length,
      project: matched.filter((s) => s.vendor === 'project').length,
    };
  }, [skills, search]);

  const visibleSkills = useMemo(() => {
    const query = search.trim().toLowerCase();
    return skills.filter((skill) => {
      if (filter === 'installed' && !skill.installed) return false;
      if (filter !== 'all' && filter !== 'installed' && skill.vendor !== filter) return false;
      if (!query) return true;
      return [skill.id, skill.name, skill.title, skill.description, skill.summaryRu ?? '', ...skill.tags]
        .join(' ')
        .toLowerCase()
        .includes(query);
    });
  }, [skills, search, filter]);

  async function runAction(id: string, action: () => Promise<SkillsSnapshot>) {
    setBusyId(id);
    setLocalError('');
    try {
      const next = await action();
      onSnapshot(next);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Не удалось выполнить действие.');
    } finally {
      setBusyId(null);
    }
  }

  async function loadDetail(id: string) {
    if (details[id] || loadingDetail[id]) return;
    setLoadingDetail((current) => ({ ...current, [id]: true }));
    try {
      const detail = await window.amadeus.skillsRead(id);
      setDetails((current) => ({ ...current, [id]: detail }));
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Не удалось загрузить содержимое скилла.');
    } finally {
      setLoadingDetail((current) => ({ ...current, [id]: false }));
    }
  }

  async function openCustomEditor(skill?: SkillSummary) {
    setPreview(null);
    setUrlOpen(false);
    setLocalError('');
    if (!skill) {
      setIdTouched(false);
      setCustomDraft({ id: '', title: '', description: '', body: '' });
      return;
    }
    try {
      const detail = details[skill.id] ?? await window.amadeus.skillsRead(skill.id);
      setDetails((current) => ({ ...current, [skill.id]: detail }));
      setIdTouched(true);
      setCustomDraft({
        editingId: skill.id,
        id: skill.id,
        title: skill.title,
        description: skill.description,
        body: detail.body,
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Не удалось открыть скилл для редактирования.');
    }
  }

  async function saveCustom() {
    if (!customDraft) return;
    const id = (customDraft.id || slugifySkillId(customDraft.title)).trim();
    setImporting(true);
    setLocalError('');
    try {
      const next = await window.amadeus.skillsSaveCustom({
        id,
        title: customDraft.title.trim(),
        description: customDraft.description.trim(),
        body: customDraft.body.trim(),
      });
      setDetails((current) => {
        const copy = { ...current };
        delete copy[id];
        return copy;
      });
      onSnapshot(next);
      setCustomDraft(null);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Не удалось сохранить скилл. Проверьте ID и поля.');
    } finally {
      setImporting(false);
    }
  }

  async function previewFileImport() {
    setImporting(true);
    setLocalError('');
    setCustomDraft(null);
    try {
      const result = await window.amadeus.skillsPreviewImportFile();
      if (!result) return;
      setPreview(result);
      setPreviewId(result.suggestedId);
      setPreviewTitle(result.name);
      setUrlOpen(false);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Не удалось прочитать файл скилла.');
    } finally {
      setImporting(false);
    }
  }

  async function previewUrlImport() {
    if (!importUrl.trim()) return;
    setImporting(true);
    setLocalError('');
    setCustomDraft(null);
    try {
      const result = await window.amadeus.skillsPreviewImportUrl(importUrl.trim());
      setPreview(result);
      setPreviewId(result.suggestedId);
      setPreviewTitle(result.name);
      setUrlOpen(false);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Не удалось загрузить скилл по ссылке.');
    } finally {
      setImporting(false);
    }
  }

  async function confirmPreviewImport() {
    if (!preview) return;
    setImporting(true);
    setLocalError('');
    try {
      const next = await window.amadeus.skillsConfirmImport({
        id: previewId.trim(),
        title: previewTitle.trim() || preview.name,
        raw: preview.raw,
        source: preview.source,
        repoUrl: preview.repoUrl,
        sourcePath: preview.sourcePath,
      });
      onSnapshot(next);
      setPreview(null);
      setImportUrl('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Не удалось установить импортированный скилл.');
    } finally {
      setImporting(false);
    }
  }

  const rules = snapshot?.projectRules;
  const activeFilterKeys = (Object.keys(filterLabels) as SkillFilter[]).filter(
    (key) => key !== 'project' || hasProjectSkills || filter === 'project',
  );

  return (
    <div className="skills-marketplace">
      <section className="pref-group skills-rules-section">
        <h3>Правила проекта</h3>
        <label>
          <input
            type="checkbox"
            checked={projectRulesEnabled}
            onChange={(event) => void onToggleProjectRules(event.currentTarget.checked)}
          />
          <span>Подключать <code>AGENTS.md</code> / <code>CLAUDE.md</code> из открытого проекта</span>
        </label>
        <p className="skills-rules-status">
          {!rules?.hasProject
            ? 'Откройте папку проекта, чтобы Amadeus автоматически находил AGENTS.md или CLAUDE.md.'
            : rules.fileName
              ? `Найден ${rules.fileName} (${formatTokens(rules.tokenEstimate)}${rules.truncated ? ', будет обрезан до лимита' : ''}).`
              : 'В корне текущего проекта пока нет AGENTS.md или CLAUDE.md.'}
        </p>
      </section>

      <section className="pref-group skills-catalog-section">
        <div className="skills-header-row">
          <h3>Каталог скиллов</h3>
          <div className="skills-top-actions">
            <button type="button" disabled={importing} onClick={() => void openCustomEditor()}>Создать</button>
            <button type="button" disabled={importing} onClick={() => void previewFileImport()}>Импорт .md</button>
            <button type="button" disabled={importing} aria-expanded={urlOpen} onClick={() => {
              setUrlOpen((open) => !open);
              setCustomDraft(null);
              setLocalError('');
            }}>С GitHub</button>
          </div>
        </div>
        <p>Проверенные open-source скиллы Anthropic, OpenAI и Google Gemini (Apache-2.0 / MIT) работают офлайн. Ставьте только нужные: модель загружает полный текст по запросу через <code>read_skill</code>.</p>

        {urlOpen && (
          <form className="skills-inline-panel" onSubmit={(event) => {
            event.preventDefault();
            void previewUrlImport();
          }}>
            <label className="pref-field">
              Ссылка на SKILL.md в GitHub
              <input
                type="url"
                required
                placeholder="https://github.com/owner/repo/blob/main/skills/my-skill/SKILL.md"
                value={importUrl}
                onChange={(event) => setImportUrl(event.currentTarget.value)}
              />
            </label>
            <div className="skills-inline-actions">
              <button type="button" disabled={importing} onClick={() => setUrlOpen(false)}>Отмена</button>
              <button type="submit" disabled={importing || !importUrl.trim()}>{importing ? 'Проверяем…' : 'Проверить'}</button>
            </div>
          </form>
        )}

        {preview && (
          <div className="skills-inline-panel skills-security-preview" role="region" aria-label="Превью безопасности скилла">
            <div className="skills-preview-head">
              <strong>Превью перед установкой</strong>
              <span className="skill-meta-pill">{preview.source === 'github' ? 'GitHub' : 'Локальный файл'}</span>
            </div>
            <div className="pref-fields">
              <label className="pref-field">
                ID (латиница, цифры, дефис)
                <input value={previewId} onChange={(event) => setPreviewId(event.currentTarget.value)} maxLength={64} />
              </label>
              <label className="pref-field">
                Название
                <input value={previewTitle} onChange={(event) => setPreviewTitle(event.currentTarget.value)} maxLength={120} />
              </label>
            </div>
            <div className="skill-card-meta">
              <span className="skill-meta-pill">{preview.security.license}</span>
              <span className="skill-meta-pill">{formatTokens(preview.security.tokenEstimate)}</span>
              <span className="skill-meta-pill">{preview.security.lineCount} строк</span>
            </div>
            {preview.security.warnings.length > 0 ? (
              <ul className="skills-warning-list">
                {preview.security.warnings.map((warning) => (
                  <li key={`${warning.code}:${warning.message}`} data-level={warning.level}>
                    {warning.message}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="skills-safe-note">Подозрительных команд, обращений к секретам и признаков инъекций не найдено.</p>
            )}
            <details className="skill-preview-details">
              <summary>Показать содержимое SKILL.md</summary>
              <div className="skill-markdown-body">
                <MessageMarkdown text={preview.body} streaming={false} />
              </div>
            </details>
            <div className="skills-inline-actions">
              <button type="button" disabled={importing} onClick={() => setPreview(null)}>Отмена</button>
              <button type="button" className="skill-primary-button" disabled={importing || !previewId.trim()} onClick={() => void confirmPreviewImport()}>
                {importing ? 'Установка…' : 'Установить скилл'}
              </button>
            </div>
          </div>
        )}

        {customDraft && (
          <form className="skills-inline-panel" onSubmit={(event) => {
            event.preventDefault();
            void saveCustom();
          }}>
            <div className="skills-preview-head">
              <strong>{customDraft.editingId ? 'Редактирование скилла' : 'Новый пользовательский скилл'}</strong>
              <span className="skill-meta-pill">{formatTokens(estimateTokens(customDraft.body))}</span>
            </div>
            <div className="pref-fields">
              <label className="pref-field">
                Название
                <input
                  required
                  maxLength={120}
                  value={customDraft.title}
                  onChange={(event) => {
                    const title = event.currentTarget.value;
                    setCustomDraft((current) => current && ({
                      ...current,
                      title,
                      id: !current.editingId && !idTouched ? slugifySkillId(title) : current.id,
                    }));
                  }}
                />
              </label>
              <label className="pref-field">
                ID (для /вызова)
                <input
                  required
                  maxLength={64}
                  disabled={Boolean(customDraft.editingId)}
                  placeholder="my-skill"
                  value={customDraft.id}
                  onChange={(event) => {
                    setIdTouched(true);
                    setCustomDraft((current) => current && ({ ...current, id: event.currentTarget.value }));
                  }}
                />
              </label>
            </div>
            <label className="pref-field">
              Описание (когда модели стоит использовать скилл)
              <input
                required
                maxLength={1000}
                value={customDraft.description}
                onChange={(event) => setCustomDraft((current) => current && ({ ...current, description: event.currentTarget.value }))}
              />
            </label>
            <label className="pref-field">
              Инструкции (Markdown)
              <textarea
                required
                rows={8}
                className="skills-textarea"
                value={customDraft.body}
                onChange={(event) => setCustomDraft((current) => current && ({ ...current, body: event.currentTarget.value }))}
              />
            </label>
            <div className="skills-inline-actions">
              <button type="button" disabled={importing} onClick={() => setCustomDraft(null)}>Отмена</button>
              <button type="submit" className="skill-primary-button" disabled={importing}>
                {importing ? 'Сохранение…' : 'Сохранить'}
              </button>
            </div>
          </form>
        )}

        {(error || localError) && (
          <p role="alert">
            {localError || error}{' '}
            {error && <button type="button" onClick={() => void onRefresh()}>Повторить</button>}
          </p>
        )}

        <div className="integration-toolbar skills-toolbar">
          <input
            type="search"
            className="connection-search"
            aria-label="Поиск скиллов"
            placeholder="Название, описание или тег"
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        </div>
        <div className="integration-filters skills-filters" role="group" aria-label="Фильтр скиллов">
          {activeFilterKeys.map((key) => (
            <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {filterLabels[key]} · {counts[key]}
            </button>
          ))}
        </div>

        {loading && !snapshot && <p role="status">Загружаем каталог скиллов…</p>}
        {!loading && visibleSkills.length === 0 && (
          <p role="status">
            Подходящие скиллы не найдены.{' '}
            {(search || filter !== 'all') && (
              <button type="button" onClick={() => { setSearch(''); setFilter('all'); }}>Сбросить фильтры</button>
            )}
          </p>
        )}

        <div className="skills-grid">
          {visibleSkills.map((skill) => {
            const busy = busyId === skill.id;
            const detail = details[skill.id];
            return (
              <article key={skill.id} className="skill-card" data-installed={skill.installed || undefined} data-enabled={skill.enabled || undefined}>
                <div className="skill-card-head">
                  <span className="skill-vendor-badge" data-vendor={skill.vendor} aria-hidden="true">
                    {vendorInitials[skill.vendor]}
                  </span>
                  <div className="skill-card-title-group">
                    <h4>{skill.title}</h4>
                    <code className="skill-id-code">/{skill.id}</code>
                  </div>
                  <div className="skill-card-actions">
                    {!skill.installed ? (
                      <button
                        type="button"
                        className="skill-primary-button"
                        disabled={busy}
                        onClick={() => void runAction(skill.id, () => window.amadeus.skillsInstall(skill.id))}
                      >
                        {busy ? 'Установка…' : 'Установить'}
                      </button>
                    ) : (
                      <>
                        <label className="skill-toggle-label">
                          <input
                            type="checkbox"
                            checked={skill.enabled}
                            disabled={busy}
                            onChange={(event) => {
                              const enabled = event.currentTarget.checked;
                              void runAction(skill.id, () => window.amadeus.skillsToggle({ id: skill.id, enabled }));
                            }}
                          />
                          <span>{skill.enabled ? 'Вкл' : 'Выкл'}</span>
                        </label>
                        {skill.source === 'custom' && (
                          <button type="button" disabled={busy} onClick={() => void openCustomEditor(skill)}>
                            Изменить
                          </button>
                        )}
                        {!skill.readOnly && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void runAction(skill.id, () => window.amadeus.skillsUninstall(skill.id))}
                          >
                            Удалить
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <p className="skill-card-desc">{skill.summaryRu || skill.description}</p>
                <div className="skill-card-meta">
                  <span className="skill-meta-pill" data-vendor={skill.vendor}>{vendorLabels[skill.vendor]}</span>
                  <span className="skill-meta-pill">{skill.license}</span>
                  <span className="skill-meta-pill">{formatTokens(skill.tokenEstimate)}</span>
                  {skill.references.length > 0 && (
                    <span className="skill-meta-pill">+{skill.references.length} справ.</span>
                  )}
                </div>
                <details
                  className="skill-preview-details"
                  onToggle={(event) => {
                    if (event.currentTarget.open) void loadDetail(skill.id);
                  }}
                >
                  <summary>Инструкции SKILL.md</summary>
                  {loadingDetail[skill.id] && <p role="status">Загружаем SKILL.md…</p>}
                  {detail && (
                    <div className="skill-detail-content">
                      {detail.references.length > 0 && (
                        <p className="skill-refs-note">Справочные файлы: <code>{detail.references.join(', ')}</code></p>
                      )}
                      {detail.repoUrl && (
                        <p className="skill-refs-note">
                          Источник:{' '}
                          <a
                            href={detail.repoUrl}
                            onClick={(event) => {
                              event.preventDefault();
                              void window.amadeus.openMessageLink(detail.repoUrl!);
                            }}
                          >
                            {detail.repoUrl.replace(/^https?:\/\//, '')}
                          </a>
                        </p>
                      )}
                      <div className="skill-markdown-body">
                        <MessageMarkdown text={detail.body} streaming={false} />
                      </div>
                    </div>
                  )}
                </details>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
