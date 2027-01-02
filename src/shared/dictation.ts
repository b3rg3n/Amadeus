import { z } from 'zod';

// Limit per WAV frame for the b5907-vulkan-3 worker, not per chat recording.
export const DICTATION_SECONDS = 60;
export const DICTATION_SAMPLE_RATE = 16_000;
export const WAV_HEADER_BYTES = 44;
export const MAX_DICTATION_BYTES = WAV_HEADER_BYTES + DICTATION_SECONDS * DICTATION_SAMPLE_RATE * 2;

export const WHISPER_REVISION = '5359861c739e955e79d9a303bcbc70fb988958b1';
export const modelIdSchema = z.enum(['base-q5_1', 'small-q5_1', 'small', 'medium-q5_0', 'medium',
  'large-v3-turbo-q5_0', 'large-v3-turbo', 'large-v3-q5_0', 'large-v3']);
export type WhisperModelId = z.infer<typeof modelIdSchema>;
export const BASE_MODEL = 'base-q5_1';

type Model = { name: string; bytes: number; sha256: string; quality: string; memoryGiB: number };
export const whisperModels: Record<WhisperModelId, Model> = {
  'base-q5_1': { name: 'Base Q5_1', bytes: 59707625, sha256: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898', quality: 'Базовое', memoryGiB: 1 },
  'small-q5_1': { name: 'Small Q5_1', bytes: 190085487, sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb', quality: 'Хорошее', memoryGiB: 2 },
  small: { name: 'Small FP16', bytes: 487601967, sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b', quality: 'Хорошее', memoryGiB: 2 },
  'medium-q5_0': { name: 'Medium Q5_0', bytes: 539212467, sha256: '19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f', quality: 'Высокое', memoryGiB: 3 },
  medium: { name: 'Medium FP16', bytes: 1533763059, sha256: '6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208', quality: 'Высокое', memoryGiB: 4 },
  'large-v3-turbo-q5_0': { name: 'Large V3 Turbo Q5_0', bytes: 574041195, sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2', quality: 'Очень высокое', memoryGiB: 3 },
  'large-v3-turbo': { name: 'Large V3 Turbo FP16', bytes: 1624555275, sha256: '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69', quality: 'Очень высокое', memoryGiB: 5 },
  'large-v3-q5_0': { name: 'Large V3 Q5_0', bytes: 1081140203, sha256: 'd75795ecff3f83b5faa89d1900604ad8c780abd5739fae406de19f23ecd98ad1', quality: 'Очень высокое', memoryGiB: 4 },
  'large-v3': { name: 'Large V3 FP16', bytes: 3095033483, sha256: '64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2', quality: 'Максимальное', memoryGiB: 7 },
};

const contextText = z.string().max(1000).refine((value) => !value.includes('\0'));
export const dictationSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  preloadOnStartup: z.boolean().default(false),
  keepLoaded: z.boolean().default(false),
  model: modelIdSchema.default(BASE_MODEL),
  device: z.enum(['auto', 'cpu', 'vulkan']).default('auto'),
  gpu: z.number().int().min(0).max(127).nullable().default(null),
  language: z.enum(['auto', 'ru', 'en', 'uk', 'de', 'fr', 'es', 'it', 'pt', 'pl', 'tr', 'ja', 'ko', 'zh']).default('ru'),
  threads: z.number().int().min(1).max(64).nullable().default(null),
  prompt: contextText.default(''),
  replacements: z.string().max(4000).default(''),
  microphone: z.string().max(512).default(''),
  noiseSuppression: z.boolean().default(true),
  vad: z.boolean().default(false),
  vadSensitivity: z.enum(['low', 'normal', 'high']).default('normal'),
  voiceFormatting: z.boolean().default(false),
  ignoredPhrases: contextText.default('Дима Торжок'),
  terms: contextText.default("Amadeus, Electron, TypeScript, JavaScript, React, .NET, C#, ASP.NET Core, GitHub, OpenCode, Claude, OpenAI, GPT, Qwen, LM Studio, PlusVibeAPI, whisper.cpp, Vulkan, Ryzen, Radeon, API, SDK, PowerShell, Kotlin, Android, Ren'Py, Skitetsky"),
  statistics: z.boolean().default(false),
  beamSize: z.number().int().min(1).max(8).default(5),
});
export type DictationSettings = z.infer<typeof dictationSettingsSchema>;
export type DictationGpu = { id: number; name: string; memoryBytes: number };
export type DictationHardware = { mac?: boolean; gpus: DictationGpu[]; threads: number };
export type WhisperRuntimeStatus = { phase: 'unloaded' | 'loading' | 'ready' | 'recognizing' | 'unloading' | 'error'; model?: WhisperModelId };
export type WhisperModelStatus = 'installed' | 'missing' | 'damaged';
export type ModelDownload = { id: WhisperModelId; received: number; total: number; bytesPerSecond: number };
export type DictationResult = {
  text: string;
  stats: {
    model: WhisperModelId;
    requested: DictationSettings['device'];
    backend: 'metal' | 'cpu' | 'vulkan';
    deviceName?: string;
    requestedGpu?: string;
    fallback: boolean;
    reused?: boolean;
    singleUseFallback?: boolean;
    audioMs: number;
    loadMs?: number;
    processingMs: number;
    totalMs: number;
    rtf: number;
  };
};
