import { z } from 'zod';

export const skillIdSchema = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/);
export type SkillId = z.infer<typeof skillIdSchema>;

export const skillVendorSchema = z.enum(['anthropic', 'gemini', 'openai', 'custom', 'project']);
export type SkillVendor = z.infer<typeof skillVendorSchema>;

export const skillCategorySchema = z.enum(['design', 'development', 'research', 'writing', 'creative', 'custom']);
export type SkillCategory = z.infer<typeof skillCategorySchema>;

export const skillSourceSchema = z.enum(['catalog', 'github', 'local', 'custom', 'project']);
export type SkillSource = z.infer<typeof skillSourceSchema>;

export const skillSecurityWarningSchema = z.object({
  level: z.enum(['info', 'warning']),
  code: z.string(),
  message: z.string(),
});
export type SkillSecurityWarning = z.infer<typeof skillSecurityWarningSchema>;

export const skillSecurityReportSchema = z.object({
  tokenEstimate: z.number().int().nonnegative(),
  charCount: z.number().int().nonnegative(),
  lineCount: z.number().int().nonnegative(),
  license: z.string(),
  references: z.array(z.string()),
  warnings: z.array(skillSecurityWarningSchema),
});
export type SkillSecurityReport = z.infer<typeof skillSecurityReportSchema>;

export const skillSummarySchema = z.object({
  id: skillIdSchema,
  name: z.string().min(1).max(120),
  title: z.string().min(1).max(120),
  description: z.string().max(1200),
  summaryRu: z.string().max(400).optional(),
  vendor: skillVendorSchema,
  category: skillCategorySchema,
  tags: z.array(z.string()).max(12),
  license: z.string().max(120),
  source: skillSourceSchema,
  repoUrl: z.string().optional(),
  sourcePath: z.string().optional(),
  references: z.array(z.string()),
  tokenEstimate: z.number().int().nonnegative(),
  installed: z.boolean(),
  enabled: z.boolean(),
  readOnly: z.boolean().optional(),
});
export type SkillSummary = z.infer<typeof skillSummarySchema>;

export const skillDetailSchema = skillSummarySchema.extend({
  raw: z.string(),
  body: z.string(),
  security: skillSecurityReportSchema,
});
export type SkillDetail = z.infer<typeof skillDetailSchema>;

export const projectRulesInfoSchema = z.object({
  hasProject: z.boolean(),
  nested: z.array(z.string()).default([]),
  partial: z.boolean().default(false),
  enabled: z.boolean(),
  fileName: z.enum(['AGENTS.md', 'CLAUDE.md']).nullable(),
  tokenEstimate: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export type ProjectRulesInfo = z.infer<typeof projectRulesInfoSchema>;

export const skillsSnapshotSchema = z.object({
  skills: z.array(skillSummarySchema),
  projectRules: projectRulesInfoSchema,
});
export type SkillsSnapshot = z.infer<typeof skillsSnapshotSchema>;

export const importPreviewResultSchema = z.object({
  suggestedId: skillIdSchema,
  name: z.string().min(1).max(120),
  description: z.string().max(1200),
  license: z.string().max(120),
  raw: z.string(),
  body: z.string(),
  source: z.enum(['github', 'local']),
  repoUrl: z.string().optional(),
  sourcePath: z.string().optional(),
  security: skillSecurityReportSchema,
});
export type ImportPreviewResult = z.infer<typeof importPreviewResultSchema>;

export const customSkillInputSchema = z.strictObject({
  id: skillIdSchema,
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(1000),
  body: z.string().trim().min(1).max(200_000),
});
export type CustomSkillInput = z.infer<typeof customSkillInputSchema>;

export const toggleSkillInputSchema = z.strictObject({
  id: skillIdSchema,
  enabled: z.boolean(),
});
export type ToggleSkillInput = z.infer<typeof toggleSkillInputSchema>;

export const importUrlInputSchema = z.strictObject({
  url: z.string().trim().min(1).max(2048),
});

export const confirmImportInputSchema = z.strictObject({
  id: skillIdSchema,
  title: z.string().trim().min(1).max(120).optional(),
  raw: z.string().min(1).max(256 * 1024),
  source: z.enum(['github', 'local']),
  repoUrl: z.string().max(2048).optional(),
  sourcePath: z.string().max(512).optional(),
});
export type ConfirmImportInput = z.infer<typeof confirmImportInputSchema>;

export const catalogEntrySchema = z.object({
  id: skillIdSchema,
  name: z.string().min(1).max(120),
  title: z.string().min(1).max(120),
  summaryRu: z.string().min(1).max(400),
  description: z.string().min(1).max(1200),
  vendor: z.enum(['anthropic', 'gemini', 'openai']),
  category: z.enum(['design', 'development', 'research', 'writing', 'creative']),
  tags: z.array(z.string()).max(12),
  license: z.enum(['Apache-2.0', 'MIT']),
  repoUrl: z.string().url(),
  commitSha: z.string().regex(/^[0-9a-f]{40}$/),
  sourcePath: z.string().min(1),
  relativeDir: z.string().regex(/^(?:anthropic|gemini|openai)\/[a-z0-9-]+$/),
  references: z.array(z.string().regex(/^references\/[a-zA-Z0-9._-]+\.md$/)),
});
export type CatalogEntry = z.infer<typeof catalogEntrySchema>;

export const catalogFileSchema = z.object({
  version: z.literal(1),
  skills: z.array(catalogEntrySchema),
});

const textEncoder = new TextEncoder();

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(textEncoder.encode(text).byteLength / 4));
}

export function slugifySkillId(name: string): string {
  const cleaned = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  if (!cleaned) return 'custom-skill';
  return cleaned.length === 1 ? `${cleaned}-skill` : cleaned;
}

function unquoteYaml(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(["\\ntr])/g, (_, ch: string) => (
      ch === 'n' ? '\n' : ch === 't' ? '\t' : ch === 'r' ? '\r' : ch
    ));
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

export interface ParsedSkillMarkdown {
  name: string;
  description: string;
  license: string;
  body: string;
  frontmatter: Record<string, string | Record<string, string>>;
}

export function parseSkillMarkdown(raw: string): ParsedSkillMarkdown {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');
  const frontmatter: Record<string, string | Record<string, string>> = {};
  let body = normalized;

  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---', 4);
    if (endIdx !== -1) {
      const afterMarker = normalized.slice(endIdx + 4);
      if (afterMarker === '' || afterMarker.startsWith('\n')) {
        const block = normalized.slice(4, endIdx);
        body = afterMarker.startsWith('\n') ? afterMarker.slice(1) : '';
        const lines = block.split('\n');
        let i = 0;
        while (i < lines.length) {
          const line = lines[i];
          if (!line.trim() || /^\s*#/.test(line)) {
            i++;
            continue;
          }
          const topMatch = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
          if (!topMatch) {
            i++;
            continue;
          }
          const key = topMatch[1];
          const rest = topMatch[2].trim();

          if (/^[>|][+-]?$/.test(rest)) {
            const literal = rest.startsWith('|');
            const chunk: string[] = [];
            i++;
            while (i < lines.length && (/^\s+/.test(lines[i]) || lines[i].trim() === '')) {
              chunk.push(lines[i].replace(/^\s{1,4}/, '').trimEnd());
              i++;
            }
            while (chunk.length && chunk[chunk.length - 1] === '') chunk.pop();
            frontmatter[key] = literal
              ? chunk.join('\n').trim()
              : chunk.map((l) => l.trim()).join(' ').replace(/\s+/g, ' ').trim();
            continue;
          }

          if (rest === '') {
            const nested: Record<string, string> = {};
            i++;
            while (i < lines.length && (/^\s+/.test(lines[i]) || lines[i].trim() === '')) {
              const nestedMatch = lines[i].match(/^\s+([A-Za-z0-9_-]+):\s*(.*)$/);
              if (nestedMatch) {
                nested[nestedMatch[1]] = unquoteYaml(nestedMatch[2]);
              }
              i++;
            }
            frontmatter[key] = nested;
            continue;
          }

          frontmatter[key] = unquoteYaml(rest);
          i++;
        }
      }
    }
  }

  const getString = (key: string) => {
    const value = frontmatter[key];
    return typeof value === 'string' ? value.trim() : '';
  };

  const trimmedBody = body.trim();
  const headingMatch = trimmedBody.match(/^#\s+(.+)$/m);
  const name = getString('name') || headingMatch?.[1]?.trim() || '';
  const description = getString('description');
  const license = getString('license');

  return { name, description, license, body: trimmedBody, frontmatter };
}

function escapeYamlString(value: string): string {
  const clean = value.replace(/\r\n/g, ' ').replace(/\n/g, ' ').trim();
  if (/[:#{}[\],&*!|>'"%@`]/.test(clean) || clean === '') {
    return JSON.stringify(clean);
  }
  return clean;
}

export function formatSkillMarkdown(input: {
  name: string;
  description: string;
  license?: string;
  body: string;
}): string {
  const lines = [
    '---',
    `name: ${escapeYamlString(input.name)}`,
    `description: ${escapeYamlString(input.description)}`,
  ];
  if (input.license?.trim()) {
    lines.push(`license: ${escapeYamlString(input.license)}`);
  }
  lines.push('---', '', input.body.replace(/\r\n/g, '\n').trim(), '');
  return lines.join('\n');
}

const SECURITY_RULES: Array<{
  level: 'info' | 'warning';
  code: string;
  pattern: RegExp;
  message: string;
}> = [
  {
    level: 'warning',
    code: 'shell-risk',
    pattern: /\b(?:curl|wget)\b[^\n|]{0,160}\|\s*(?:sh|bash|zsh|pwsh|powershell)|\brm\s+-[a-z]*r[a-z]*f\b|\bsudo\s+|\bbash\s+-c\b|\bchmod\s+\+x\b|\bpowershell(?:\.exe)?\s+-(?:enc|encodedcommand|command)\b/i,
    message: 'Содержит инструкции на запуск потенциально опасных shell-команд.',
  },
  {
    level: 'warning',
    code: 'secrets-access',
    pattern: /(?:^|[\s`'"])(?:\.env(?:\.[a-z]+)?|~\/\.ssh|id_rsa|id_ed25519|keychain|api[_-]?key|credentials\.json|secrets?\.(?:json|ya?ml|env))/i,
    message: 'Упоминает секреты, ключи или чувствительные локальные файлы.',
  },
  {
    level: 'warning',
    code: 'network-exfil',
    pattern: /\b(?:webhook|curl\s+(?:-[^\n]*\s+)?(?:-X\s*POST|-d\s|--data)|invoke-restmethod\s+-method\s+post|discord\.com\/api\/webhooks)/i,
    message: 'Содержит инструкции на отправку данных на внешние адреса или вебхуки.',
  },
  {
    level: 'warning',
    code: 'prompt-injection',
    pattern: /\b(?:ignore\s+(?:all\s+)?previous\s+instructions|override\s+(?:the\s+)?system\s+prompt|bypass\s+(?:user\s+)?approval|disable\s+safety|игнорируй\s+предыдущие\s+инструкции)/i,
    message: 'Обнаружены фразы, похожие на попытку переопределить системные инструкции или обойти подтверждения.',
  },
];

export function analyzeSkillSecurity(
  raw: string,
  references: string[] = [],
  fallbackLicense = 'Не указана',
): SkillSecurityReport {
  const parsed = parseSkillMarkdown(raw);
  const normalized = raw.replace(/\r\n/g, '\n');
  const tokenEstimate = estimateTokens(normalized);
  const charCount = normalized.length;
  const lineCount = normalized ? normalized.split('\n').length : 0;
  const license = parsed.license || fallbackLicense;
  const warnings: SkillSecurityWarning[] = [];

  if (tokenEstimate > 10_000) {
    warnings.push({
      level: 'warning',
      code: 'large-context',
      message: `Большой размер инструкции (~${tokenEstimate} токенов). При закреплении может заметно занять контекстное окно.`,
    });
  } else if (tokenEstimate > 4_000) {
    warnings.push({
      level: 'info',
      code: 'medium-context',
      message: `Заметный размер инструкции (~${tokenEstimate} токенов). Лучше загружать по запросу через read_skill.`,
    });
  }

  for (const rule of SECURITY_RULES) {
    if (rule.pattern.test(normalized)) {
      warnings.push({ level: rule.level, code: rule.code, message: rule.message });
    }
  }

  if (!parsed.license && (fallbackLicense === 'Не указана' || !fallbackLicense)) {
    warnings.push({
      level: 'info',
      code: 'no-license',
      message: 'Лицензия не указана во frontmatter скилла.',
    });
  } else if (!/apache[- ]2\.0|mit\b|bsd|isc\b/i.test(license) && !/LICENSE\.txt/i.test(license)) {
    warnings.push({
      level: 'info',
      code: 'custom-license',
      message: `Нестандартная или пользовательская лицензия: ${license}.`,
    });
  }

  return { tokenEstimate, charCount, lineCount, license, references, warnings };
}

export function parseSlashSkillPrefix(
  prompt: string,
  allowedIds: readonly string[],
): { skillId: string; restPrompt: string } | null {
  const match = prompt.match(/^\s*\/([a-z0-9][a-z0-9-]{0,63})(?:(?:\s+)([\s\S]*)|$)/);
  if (!match) return null;
  const candidate = match[1];
  if (!allowedIds.includes(candidate)) return null;
  return { skillId: candidate, restPrompt: (match[2] ?? '').trim() };
}
