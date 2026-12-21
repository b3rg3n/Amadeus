import { z } from 'zod';

export const settingsSchema = z.object({
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#E4002B'),
});

export type Settings = z.infer<typeof settingsSchema>;
