import { z } from 'zod';
import { apiKeySchema } from './connections';

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
export const LM_STUDIO_BASE_URL = 'http://127.0.0.1:1234/v1';
const baseURLSchema = z.string().trim().max(2048).transform((value, ctx) => {
  try {
    if (!/^https?:\/\//i.test(value) || /[\u0000-\u0020\u007f\\?#]/.test(value)) throw new Error();
    const url = new URL(value);
    if (url.username || url.password || (url.protocol !== 'https:' && !loopbackHosts.has(url.hostname))) throw new Error();
    return url.href.replace(/\/+$/, '');
  } catch {
    ctx.addIssue({ code: 'custom', message: 'Укажите HTTPS-адрес или HTTP-адрес localhost, 127.0.0.1 либо [::1].' });
    return z.NEVER;
  }
});

export const compatibleConfigSchema = z.strictObject({
  id: z.uuid(), name: z.string().trim().min(1).max(80), baseURL: baseURLSchema, useKey: z.boolean(),
  apiType: z.enum(['openai', 'lm-studio']).optional(),
});
export const saveCompatibleSchema = compatibleConfigSchema.omit({ id: true }).extend({ key: apiKeySchema.optional() }).refine(
  ({ apiType, baseURL }) => apiType !== 'lm-studio' || (loopbackHosts.has(new URL(baseURL).hostname) && new URL(baseURL).pathname === '/v1'),
  { path: ['baseURL'], message: 'Для LM Studio укажите локальный адрес сервера с окончанием /v1.' },
);
export const compatibleProfileIdSchema = z.uuid();
export const modelIdSchema = z.string().trim().min(1).max(1024);
export type CompatibleProfileInput = z.input<typeof saveCompatibleSchema>;
export type CompatibleProfile = z.output<typeof compatibleConfigSchema> & { kind: 'openai'; hasKey: boolean; temporaryKey: boolean };
export const POLZA_PROFILE = {
  id: '76206bc4-f3ae-49b8-9910-879c52b3fad3',
  name: 'Polza.ai', baseURL: 'https://polza.ai/api/v1', kind: 'openai', apiType: 'openai',
  useKey: true, hasKey: false, temporaryKey: false,
} as const satisfies CompatibleProfile;
