import { DEFAULT_LIMITS, runLimitsSchema } from './run-limits';
import { z } from 'zod';
import { dictationSettingsSchema } from './dictation';

export const HEX_ACCENT_PATTERN = /^#[0-9a-fA-F]{6}$/;
export const MIN_SURFACE_OPACITY = 20;
export const MAX_SURFACE_OPACITY = 100;

const percent = z.number().int().min(0).max(100);
const bubbleOpacity = z.object({ user: percent, assistant: percent, composer: percent });
const messageOpacity = z.object({
  classic: bubbleOpacity.default({ user: 100, assistant: 100, composer: 100 }),
  'liquid-glass': bubbleOpacity.default({ user: 75, assistant: 75, composer: 65 }),
});

export const DEFAULT_SETTINGS = {
  aiTitles: true,
  projectRulesEnabled: true,
  subagentsEnabled: true,
  sharedHistory: false,
  limits: DEFAULT_LIMITS,
  discordRpcEnabled: false,
  chatWidth: 'adaptive',
  accent: '#E4002B',
  wallpaperDim: 60,
  wallpaperBlur: 0,
  messageOpacity: messageOpacity.parse({}),
  surfaceOpacity: MAX_SURFACE_OPACITY,
  windowBackground: 'solid',
  interfaceStyle: 'classic',
  dictation: dictationSettingsSchema.parse({}),
} as const;

export const generationSchema = z.object({
  wholeResponse: z.boolean().optional(),
  temperature: z.number().min(0).max(2).optional(),
  reasoning_effort: z.enum(['low', 'medium', 'high']).optional(),
}).strict();
export type GenerationOptions = z.infer<typeof generationSchema>;

export function generationKey(providerId: string, modelId: string) {
  return JSON.stringify([providerId, modelId.trim()]);
}

export function updateGeneration(current: Settings['generation'], key: string, options: GenerationOptions) {
  const next = { ...current };
  if (options.temperature === undefined && !options.reasoning_effort && !options.wholeResponse) delete next[key];
  else next[key] = options;
  return Object.keys(next).length ? next : undefined;
}

export const roleNames = {
  explorer: 'Исследование файлов', coder: 'Изменение кода', reviewer: 'Ревью',
  research: 'Веб-поиск', executor: 'Сборка и тесты', general: 'Анализ и документация',
};
export type TeamRole = keyof typeof roleNames;
export const roles = Object.keys(roleNames) as TeamRole[];
const target = z.object({
  provider: z.string().min(1),
  model: z.string().trim().min(1).max(1024),
  maxRounds: z.number().int().min(1).max(40).optional(),
  maxTools: z.number().int().min(1).max(80).optional(),
  fallbackModel: z.string().trim().min(1).max(1024).optional(),
});
const assignments = z.partialRecord(z.enum(roles), target);
export type Assignments = z.infer<typeof assignments>;
const team = z.object({ name: z.string().trim().min(1).max(64), assignments });

export const settingsSchema = z.object({
  teams: z.array(team).optional(),
  activeTeam: team.optional(),
  generation: z.record(z.string(), generationSchema).optional(),
  fullHistory: z.boolean().optional(),
  aiTitles: z.boolean().default(DEFAULT_SETTINGS.aiTitles),
  projectRulesEnabled: z.boolean().default(DEFAULT_SETTINGS.projectRulesEnabled),
  subagentsEnabled: z.boolean().default(DEFAULT_SETTINGS.subagentsEnabled),
  sharedHistory: z.boolean().default(false),
  limits: runLimitsSchema.default(DEFAULT_LIMITS),
  discordRpcEnabled: z.boolean().default(DEFAULT_SETTINGS.discordRpcEnabled),
  chatWidth: z.enum(['adaptive', 'compact', 'standard', 'wide']).default(DEFAULT_SETTINGS.chatWidth),
  accent: z.string().regex(HEX_ACCENT_PATTERN).default(DEFAULT_SETTINGS.accent),
  wallpaperDim: percent.default(60),
  wallpaperBlur: z.number().int().min(0).max(30).default(0),
  messageOpacity: messageOpacity.prefault({}),
  surfaceOpacity: z.number().int().min(MIN_SURFACE_OPACITY).max(MAX_SURFACE_OPACITY)
    .default(DEFAULT_SETTINGS.surfaceOpacity),
  windowBackground: z.enum(['solid', 'system']).default(DEFAULT_SETTINGS.windowBackground),
  interfaceStyle: z.enum(['classic', 'liquid-glass']).default(DEFAULT_SETTINGS.interfaceStyle),
  dictation: dictationSettingsSchema.prefault({}),
  backgroundModels: z.record(z.string().min(1), z.string().trim().min(1).max(1024)).optional(),
  defaultModels: z.record(z.string().min(1), z.string().trim().min(1).max(1024)).optional(),
});

export type Settings = z.infer<typeof settingsSchema>;

export function getWindowMaterial(settings: Settings, systemBackgroundAvailable: boolean): 'none' | 'mica' | 'acrylic' {
  if (!systemBackgroundAvailable) return 'none';
  if (settings.interfaceStyle === 'liquid-glass') return 'acrylic';
  return settings.windowBackground === 'system' ? 'mica' : 'none';
}

// Allowlist shared across the IPC and cloud boundaries.
export const cloudAppearance = settingsSchema.pick({
  accent: true, interfaceStyle: true, surfaceOpacity: true,
  wallpaperDim: true, wallpaperBlur: true, messageOpacity: true,
});
