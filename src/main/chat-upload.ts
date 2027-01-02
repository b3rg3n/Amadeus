import { createHash } from 'node:crypto';
import type { AccountState } from '../shared/account';
import { mediaItemSchema, type MediaConsent } from '../shared/account-data';
import { attachmentKind, type Attachment } from '../shared/attachment';
import { HttpError, Notice, type AccountRequests } from './account-http';
import type { ChatSync } from './chat-sync';
import type { WorkspaceStore } from './workspace-store';

interface UploadOptions extends AccountRequests {
  owner?: string;
  sync?: ChatSync;
  workspace?: Partial<Pick<WorkspaceStore, 'recordAttachmentIds'>>;
  mediaConsent: MediaConsent;
  onProgress: (value: NonNullable<AccountState['mediaProgress']>) => void;
}

function attachmentBytes(file: Exclude<Attachment, { type: 'cloud' }>): Buffer {
  return file.type === 'text' ? Buffer.from(file.content, 'utf8') : Buffer.from(file.content, 'base64');
}

export async function sendChat(local: Awaited<ReturnType<WorkspaceStore['exportChat']>>, sessionId: string,
  report: (fraction: number) => void, revision: string | undefined, options: UploadOptions) {
  const { owner, sync, workspace, mediaConsent, authorized, authorizedRaw, onProgress } = options;
  function mediaAllowed(file: Attachment): boolean {
    const kind = attachmentKind(file);
    return kind === 'image' ? mediaConsent.images : kind === 'audio' ? mediaConsent.audio : mediaConsent.documents;
  }

  const files = local.turns.flatMap(t => t.localAttachments ?? []);
  const needsUpload = (file: Attachment) => !(file.type === 'text' && file.localId) && file.type !== 'cloud' && mediaAllowed(file) && !(file.mediaOwner === owner && file.mediaId);
  const total = files.filter(needsUpload).length;
  let current = 0;
  const assignments: { mediaOwner: string; runId: string; index: number; mediaId: string; size: number; sha256: string }[] = [];
  let uploadedMedia = 0;
  const preparedTurns = [];
  for (const turn of local.turns) {
    const attachmentIds: string[] = [];
    for (const [index, file] of (turn.localAttachments ?? []).entries()) {
      if (!owner || file.type === 'cloud' || !needsUpload(file)) continue;
      onProgress({ current: ++current, total });
      const bytes = attachmentBytes(file);
      const sha256 = createHash('sha256').update(bytes).digest('hex').toUpperCase();
      // Stable across retries, including a lost response before the local save.
      const hex = createHash('sha256').update(JSON.stringify([owner, local.syncKey, turn.runId, index, sha256])).digest('hex');
      const mediaId = `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20,32)}`;
      try {
        if (attachmentIds.length >= 20) throw new Notice('До 20 файлов на сообщение.');
        const response = await authorizedRaw(`/media/${mediaId}?name=${encodeURIComponent(file.name)}`, 'PUT', bytes);
        const saved = mediaItemSchema.parse(await response.json());
        if (saved.id !== mediaId || saved.sha256 !== sha256 || saved.size !== bytes.length) throw new Notice('Ошибка проверки файла.');
        assignments.push({ mediaOwner: owner, runId: turn.runId, index, mediaId, size: bytes.length, sha256 });
        attachmentIds.push(mediaId);
        uploadedMedia++;
        report(0.12 + 0.58 * current / (total + 1));
      } catch (error) {
        if (!(error instanceof HttpError) || ![400,409,413,507].includes(error.status)) throw error;
        const why = error.status === 413 ? 'сервер отклонил файл из-за размера (HTTP 413)' : error.status === 507 ? 'заполнена квота' : `HTTP ${error.status}`;
        throw new Notice(`Не сохранено: ${file.name} (${why}). Повтори сохранение чата.`);
      }
    }
    preparedTurns.push({
      ...(mediaConsent.journal && turn.journal ? { journal: turn.journal } : {}),
      runId: turn.runId,
      prompt: turn.prompt,
      ...(!turn.prompt.trim() && { attachmentOnly: true }),
      outcome: turn.outcome, answer: turn.answer,
      ...(turn.modelId !== undefined ? { modelId: turn.modelId } : {}),
      providerId: turn.providerId,
      ...(attachmentIds.length ? { attachmentIds } : {}),
    });
  }
  if (!preparedTurns.length) throw new Notice('Нет сообщений для отправки.');
  const body = { title: local.title, turns: preparedTurns };
  if (local.title.trim().length < 1 || local.title.length > 120 || preparedTurns.length > 2000 ||
      preparedTurns.some(t => t.prompt.length > 524288 || t.answer.length > 524288 || (!t.outcome && !t.answer.trim())))
    throw new Notice('Проверь формат и размер истории: до 2000 пар, до 524288 символов на сообщение.');
  const bytes = Buffer.byteLength(JSON.stringify(body));
  if (bytes > 8388608) throw new Notice('Текст чата превышает 8 МиБ.');
  const path = `/sessions/sync/${local.syncKey}`;
  // Newly assigned attachment IDs disappear from later exports. Check them separately
  // so enabling media for old turns always forces a full, prefix-checked upload.
  const digest = (end: number) => createHash('sha256').update(JSON.stringify([
    local.syncKey, body.turns.slice(0, end).map(({ attachmentIds: _, ...turn }) => turn),
  ])).digest('hex');
  const saved = sync?.checkpoint(sessionId);
  const reusable = saved && saved.offset < preparedTurns.length && saved.digest === digest(saved.offset)
    && !preparedTurns.slice(0, saved.offset).some(t => t.attachmentIds);
  const checkpoint = (stamp: unknown, offset: number) =>
    typeof stamp === 'string' && /^[1-9]\d{0,18}$/.test(stamp) ? { revision: stamp, offset, digest: digest(offset) } : undefined;
  const target = 256 * 1024;
  let stamp: unknown;
  let complete = false;
  if (!revision && sync && (reusable || bytes > target)) {
    const sizes = preparedTurns.map(t => Buffer.byteLength(JSON.stringify(t)) + 1);
    let start = reusable ? saved.offset : 0;
    let basis = reusable ? saved.revision : '0';
    const totalBytes = sizes.slice(start).reduce((a, b) => a + b, 0);
    let sent = 0;
    try {
      while (start < preparedTurns.length) {
        let end = start + 1;
        let size = sizes[start];
        while (end < sizes.length && size + sizes[end] <= target) size += sizes[end++];
        const part = { title: local.title, turns: preparedTurns.slice(start, end) };
        stamp = await authorized(`${path}/delta/${basis}/${start}`, part, 'PUT');
        sent += size;
        report(0.7 + 0.25 * sent / totalBytes);
        if (end === preparedTurns.length) { complete = true; break; }
        const cursor = checkpoint(stamp, end);
        if (!cursor) break;
        sync.track(sessionId, local, true, cursor);
        basis = cursor.revision;
        start = end;
      }
    } catch (error) {
      // Old API, lost acknowledgement or a concurrent writer: reconcile via the
      // normal full PUT. It verifies every pair and never replaces another branch.
      if (!(error instanceof HttpError) || ![404, 405, 409].includes(error.status)) throw error;
    }
  }
  if (!complete) {
    report(0.7);
    stamp = await authorized(path + (revision ? `/replace/${revision}` : ''), body, 'PUT');
    report(0.95);
  }
  if (assignments.length) await workspace?.recordAttachmentIds?.(sessionId, assignments);
  const offset = preparedTurns.length - Number(preparedTurns.at(-1)?.outcome === 'pending');
  sync?.track(sessionId, local, false, checkpoint(stamp, offset));
  return uploadedMedia ? { uploadedMedia } : {};
}
