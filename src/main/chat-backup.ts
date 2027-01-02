import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LOCAL_PROJECT_ID, sessionSchema, type Session } from '../shared/workspace';

export const maxBackupBytes = 64 * 1024 * 1024;
const turn = sessionSchema.shape.turns.element.pick({ prompt: true, answer: true, providerId: true,
  modelId: true, attachments: true, status: true }).strict().refine(t => t.status !== 'running' &&
    !t.attachments?.some(a => a.type === 'cloud' || a.mediaId || a.mediaOwner || a.sha256 || a.size !== undefined));
const chat = sessionSchema.pick({ id: true, title: true, updatedAt: true, modelId: true }).extend({
  providerId: sessionSchema.shape.turns.element.shape.providerId.unwrap(), turns: z.array(turn).min(1),
}).strict();
export type PortableChat = z.infer<typeof chat>;
const envelope = z.strictObject({ format: z.literal('amadeus-chats'), version: z.literal(1),
  chats: z.array(chat).min(1), checksum: z.string() });
function digest(data: unknown) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

export function portable(s: Session, files: boolean): PortableChat | undefined {
  if (s.cacheOwner || s.syncKey || s.artifactChat || !s.turns.length || s.turns.some(t => t.status === 'running')) return;
  return { id: s.id, title: s.title, updatedAt: s.updatedAt, modelId: s.modelId, providerId: s.providerId,
    turns: s.turns.map(({ prompt, answer, modelId, providerId, status, attachments }) => ({
      prompt, answer, modelId, providerId, status,
      attachments: files ? attachments?.filter(a => a.type !== 'cloud').filter(a => a.type !== 'text' || !a.localId).map(({ name, type, content }) => ({ name, type, content })) : undefined,
    })) };
}

export function encodeBackup(sessions: Session[], files: boolean) {
  const chats = z.array(chat).parse(sessions.map(s => portable(s, files)).filter(Boolean));
  if (!chats.length) return;
  const text = JSON.stringify({ format: 'amadeus-chats', version: 1, chats, checksum: digest(chats) });
  if (Buffer.byteLength(text) > maxBackupBytes) throw new RangeError();
  return { text, chats };
}

export function decodeBackup(text: string) {
  if (Buffer.byteLength(text) > maxBackupBytes) throw new RangeError();
  const { chats, checksum } = envelope.parse(JSON.parse(text));
  if (digest(chats) !== checksum) throw new Error('Invalid checksum');
  return chats;
}

export function restoreCandidate(copy: PortableChat, existing?: Session): Session | undefined {
  const key = digest(copy);
  if (existing) {
    const original = portable(existing, copy.turns.some(t => !!t.attachments));
    if (original && digest(chat.parse(original)) === key) return;
  }
  return sessionSchema.parse({ ...copy, id: randomUUID(), restoredFrom: key, titleSource: 'manual', projectId: LOCAL_PROJECT_ID,
    turns: copy.turns.map(t => ({ ...t, runId: randomUUID() })) });
}
