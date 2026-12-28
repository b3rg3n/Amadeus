import { createHash } from 'node:crypto';
import { decodeAttachment, type Attachment } from '../shared/attachment';
import { mediaItemSchema, mediaQuotaSchema, pageSize, type DataCommand, type AccountData } from '../shared/account-data';
import { Notice, type AccountRequests } from './account-http';
import type { WorkspaceStore } from './workspace-store';

type MediaCommand = Extract<DataCommand, { op: `media-${string}` }>;
type MediaWorkspace = Pick<WorkspaceStore, 'exportChat'> & Partial<Pick<WorkspaceStore, 'hydrateAttachment'>>;

export async function accountMedia(input: MediaCommand, workspace: MediaWorkspace | undefined,
  { authorized, authorizedRaw }: AccountRequests): Promise<AccountData> {
  if (input.op === 'media-quota') {
    return { mediaQuota: mediaQuotaSchema.parse(await authorized('/media/quota')) };
  }
  if (input.op === 'media-list') {
    const page = await authorized(`/media?offset=${input.offset}&limit=${pageSize}`);
    const [items, quota] = await Promise.all([
      Promise.resolve(mediaItemSchema.array().parse(page)),
      authorized('/media/quota').then(q => mediaQuotaSchema.parse(q)),
    ]);
    return { mediaItems: items, mediaQuota: quota };
  }
  if (input.op === 'media-delete') {
    await authorized(`/media/${input.id}`, undefined, 'DELETE');
    const quota = mediaQuotaSchema.parse(await authorized('/media/quota'));
    return { mediaQuota: quota };
  }
  if (!workspace?.hydrateAttachment) throw new Notice('Проверь аккаунт.');
  const local = await workspace.exportChat(input.sessionId).catch(() => { throw new Notice('Чат не найден.'); });
  const turn = local.turns.find(t => t.runId === input.runId);
  const placeholder = turn?.localAttachments?.find(a => a.mediaId === input.mediaId);
  if (local.cacheOwner && local.cacheOwner !== input.owner) throw new Notice('Другой аккаунт.');
  if (placeholder?.type !== 'cloud') throw new Notice('Вложение не найдено в сообщении.');
  const response = await authorizedRaw(`/media/${input.mediaId}`, 'GET');
  const bytes = Buffer.from(await response.arrayBuffer());
  const sha256 = createHash('sha256').update(bytes).digest('hex').toUpperCase();
  if (placeholder.size !== bytes.length || placeholder.sha256 !== sha256)
    throw new Notice('Контрольная сумма файла не совпала. Загрузка отменена.');
  const decoded = decodeAttachment(placeholder.name, bytes, b => Buffer.from(b).toString('base64'));
  const hydrated: Attachment = { ...decoded, mediaOwner: input.owner, mediaId: input.mediaId, size: bytes.length, sha256 };
  const imported = await workspace.hydrateAttachment(input.sessionId, input.runId, input.mediaId, hydrated);
  return { imported };
}
