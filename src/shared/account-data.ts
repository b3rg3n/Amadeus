import { z } from 'zod';

const id = z.uuid();
const required = (max: number) => z.string().max(max).refine(s => !!s.trim());
export const fields = z.object({
  name: required(80), avatar: z.string().max(2048), systemPrompt: z.string().max(65536),
  facts: z.record(required(256), z.string().max(8192)).refine(f => Object.keys(f).length <= 500),
});
const chat = z.object({ title: required(512) });
const message = z.object({ userName: required(128), message: required(524288) });
const provider = z.object({ name: required(128), key: z.string().max(8192).optional() });
const artifact = z.object({ name: required(256), path: required(4096), visibility: z.int().min(0).max(2) });
export const rows = {
  sessions: chat.extend({ id, createdAt: z.string(), updatedAt: z.string() }),
  messages: message.extend({ id, sessionId: id, timestamp: z.string() }),
  providers: provider.omit({ key: true }).extend({ id, hasKey: z.boolean() }),
  artifacts: artifact.extend({ id }),
};
const target = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sessions') }),
  z.object({ kind: z.literal('providers') }),
  z.object({ kind: z.literal('artifacts') }),
  z.object({ kind: z.literal('messages'), sessionId: id }),
]);
const write = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sessions'), body: chat }),
  z.object({ kind: z.literal('messages'), sessionId: id, body: message }),
  z.object({ kind: z.literal('providers'), body: provider }),
  z.object({ kind: z.literal('artifacts'), body: artifact }),
]);
export const dataCommand = z.discriminatedUnion('op', [
  z.object({ op: z.literal('profile'), body: fields.optional() }),
  z.object({ op: z.literal('list'), target, offset: z.int().min(0).max(2147483647) }),
  z.object({ op: z.literal('delete'), target, id }),
  z.object({ op: z.literal('save'), target: write, id: id.optional() }),
]);
export const pageSize = 25;
export type DataCommand = z.infer<typeof dataCommand>;
export type Target = z.infer<typeof target>;
export type Row = z.infer<(typeof rows)[keyof typeof rows]>;
export type ProfileFields = z.infer<typeof fields>;
export type AccountData = { profile?: ProfileFields; items?: Row[]; saved?: Row };
