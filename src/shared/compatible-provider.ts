import { z } from 'zod';
import { apiKeySchema } from './plusvibe';

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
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
});
export const saveCompatibleSchema = compatibleConfigSchema.omit({ id: true }).extend({ key: apiKeySchema.optional() });
export const compatibleProfileIdSchema = z.uuid();
export const modelIdSchema = z.string().trim().min(1).max(1024);
export type CompatibleProfileInput = z.input<typeof saveCompatibleSchema>;
export type CompatibleProfile = z.output<typeof compatibleConfigSchema> & { kind: 'openai'; hasKey: boolean; temporaryKey: boolean };
