/// <reference lib="esnext.typedarrays" />
import { useEffect, useReducer, useState } from 'react';
import { forgetAttachments, readAttachments, saveAttachments } from './attachment-drafts';
import { attachmentSize, ATTACHMENT_SIZE_ERROR, decodeAttachment, MAX_ATTACHMENT_BYTES, type Attachment, type AttachmentBatch } from '../../shared/attachment';

const empty: Attachment[] = [];

async function readFiles(files: File[], remaining: number): Promise<AttachmentBatch> {
  const result: AttachmentBatch = { files: [], errors: [] };
  if (!files.length) result.errors.push('Перетащите файл, чтобы прикрепить его.');

  for (const file of files) {
    if (remaining === 0) {
      result.errors.push(ATTACHMENT_SIZE_ERROR);
      break;
    }
    try {
      if (file.size + 128 + new TextEncoder().encode(file.name).length > remaining) {
        const local = await window.amadeus.attachLocal(file);
        result.files.push(...local.files);
        result.errors.push(...local.errors);
        continue;
      }
      const attachment = decodeAttachment(file.name, new Uint8Array(await file.arrayBuffer()), (bytes) => bytes.toBase64());
      const size = attachmentSize(attachment);
      if (size > remaining) throw new Error(ATTACHMENT_SIZE_ERROR);
      result.files.push(attachment);
      remaining -= size;
    } catch (error) {
      result.errors.push(`${file.name}: ${error instanceof Error ? error.message : 'Не удалось прочитать файл.'}`);
    }
  }
  return result;
}

type DraftAttachments = { files: Attachment[]; error?: string; loading?: boolean };

export function useAttachments(sessionId?: string) {
  const [store] = useState(() => ({
    drafts: {} as Record<string, DraftAttachments>,
    pending: new Map<string, Promise<void>>(),
    failed: new Set<string>(),
    loading: new Set<string>(),
    cleanupFailed: false,
  }));
  const [, refresh] = useReducer(n => n + 1, 0);
  const { loading } = store;
  const draft = sessionId ? store.drafts[sessionId] : undefined;

  function restore(key: string) {
    if (store.drafts[key]) return Promise.resolve();
    const existing = store.pending.get(key);
    if (existing) return existing;
    const task = readAttachments(key).then(files => {
      if (store.pending.get(key) !== task) return;
      const restored = files.filter(file => file.type !== 'text' || !file.localId);
      store.drafts[key] = { files: restored, error: restored.length !== files.length
        ? 'После перезапуска выберите локальные файлы заново.' : undefined };
    }).catch(() => {
      if (store.pending.get(key) !== task) return;
      store.drafts[key] = { files: [], error: 'Не удалось восстановить вложения черновика.' };
    }).finally(() => {
      if (store.pending.get(key) === task) store.pending.delete(key);
      refresh();
    });
    store.pending.set(key, task);
    return task;
  }
  useEffect(() => { if (sessionId) void restore(sessionId); }, [sessionId]);

  function setDrafts(change: (current: typeof store.drafts) => typeof store.drafts) {
    const before = store.drafts;
    const next = store.drafts = change(before);
    if (sessionId) {
      const files = next[sessionId]?.files;
      if (files && files !== before[sessionId]?.files) {
        const finish = (ok: boolean) => {
          if (store.drafts[sessionId]?.files !== files) return;
          if (ok) store.failed.delete(sessionId);
          else store.failed.add(sessionId);
          refresh();
        };
        void saveAttachments(sessionId, files).then(() => finish(true), () => finish(false));
      }
    }
    refresh();
  }

  async function add(files?: File[]) {
    if (!sessionId || loading.has(sessionId)) return;
    const read = files ? () => readFiles(files, MAX_ATTACHMENT_BYTES - store.drafts[sessionId].files.reduce((n, f) => n + attachmentSize(f), 0)) : window.amadeus.pasteAttachments;
    loading.add(sessionId);
    await restore(sessionId);
    if (!store.drafts[sessionId]) { loading.delete(sessionId); return; }
    setDrafts((current) => ({ ...current, [sessionId]: { files: current[sessionId]?.files ?? empty, loading: true } }));
    try {
      const batch = await read();
      setDrafts((current) => {
        const value = current[sessionId];
        if (!value) { revoke(batch.files); return current; }
        const combined = [...value.files];
        const errors = [...batch.errors];
        let remaining = MAX_ATTACHMENT_BYTES - combined.reduce((size, file) => size + attachmentSize(file), 0);
        for (const file of batch.files) {
          const size = attachmentSize(file);
          if (size > remaining) {
            revoke([file]);
            errors.push(`${file.name}: ${ATTACHMENT_SIZE_ERROR}`);
            continue;
          }
          combined.push(file);
          remaining -= size;
        }
        return { ...current, [sessionId]: { files: combined, error: [...new Set(errors)].join(' ') } };
      });
    } catch {
      setDrafts((current) => current[sessionId] ? {
        ...current, [sessionId]: { files: current[sessionId].files, error: 'Не удалось прочитать вложения.' },
      } : current);
    } finally {
      loading.delete(sessionId);
    }
  }

  function revoke(files: Attachment[]) {
    for (const file of files) if (file.type === 'text' && file.localId) void window.amadeus.revokeLocal(file.localId);
  }

  function remove(files: Attachment[]) {
    revoke(files);
    if (!sessionId || !files.length) return;
    setDrafts((current) => {
      const value = current[sessionId];
      if (!value) return current;
      return { ...current, [sessionId]: { ...value, files: value.files.filter((file) => !files.includes(file)), error: undefined } };
    });
  }

  function clear(prefix: string) {
    for (const key of store.pending.keys()) if (key.startsWith(prefix)) store.pending.delete(key);
    for (const key of Object.keys(store.drafts)) if (key.startsWith(prefix)) {
      revoke(store.drafts[key].files);
      delete store.drafts[key];
      store.failed.delete(key);
    }
    void forgetAttachments(prefix).catch(() => { store.cleanupFailed = true; refresh(); });
    refresh();
  }

  const error = [draft?.error, sessionId && store.failed.has(sessionId) && 'Не удалось сохранить изменения вложений. После перезапуска может открыться старая версия черновика.',
    store.cleanupFailed && 'Не удалось очистить вложения удалённой сессии на устройстве.'].filter(Boolean).join(' ');
  return { files: draft?.files ?? empty, error, loading: Boolean(sessionId && (!draft || draft.loading)), add, remove, clear };
}
