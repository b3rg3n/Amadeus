import { DEFAULT_LIMITS, runLimitsSchema } from './run-limits';
import { z } from 'zod';
import { dictationSettingsSchema } from './dictation';

export const HEX_ACCENT_PATTERN = /^#[0-9a-fA-F]{6}$/;
export const MIN_SURFACE_OPACITY = 20;
export const MAX_SURFACE_OPACITY = 100;

export const DEFAULT_SETTINGS = {
  sharedHistory: false,
  limits: DEFAULT_LIMITS,
  discordRpcEnabled: false,
  accent: '#E4002B',
  surfaceOpacity: MAX_SURFACE_OPACITY,
  windowBackground: 'solid',
  interfaceStyle: 'classic',
  dictation: dictationSettingsSchema.parse({}),
} as const;

export const settingsSchema = z.object({
  fullHistory: z.boolean().optional(),
  sharedHistory: z.boolean().default(false),
  limits: runLimitsSchema.default(DEFAULT_LIMITS),
  discordRpcEnabled: z.boolean().default(DEFAULT_SETTINGS.discordRpcEnabled),
  accent: z.string().regex(HEX_ACCENT_PATTERN).default(DEFAULT_SETTINGS.accent),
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
