import { useRef, useState } from 'react';
import { decodeAttachment, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, type Attachment, type AttachmentBatch } from '../../shared/attachment';

const empty: Attachment[] = [];

async function readFiles(files: File[]): Promise<AttachmentBatch> {
  const result: AttachmentBatch = { files: [], errors: [] };
  if (!files.length) result.errors.push('Перетащите файл, чтобы прикрепить его.');
  if (files.length > MAX_ATTACHMENTS) result.errors.push(`Можно прикрепить до ${MAX_ATTACHMENTS} файлов.`);
  for (const file of files.slice(0, MAX_ATTACHMENTS)) {
    try {
      if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('Максимальный размер файла — 5 МБ.');
      result.files.push(decodeAttachment(file.name, new Uint8Array(await file.arrayBuffer()), (bytes) => {
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 8192) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
        }
        return btoa(binary);
      }));
    } catch (error) {
      result.errors.push(`${file.name}: ${error instanceof Error ? error.message : 'Не удалось прочитать файл.'}`);
    }
  }
  return result;
}

type DraftAttachments = { files: Attachment[]; error?: string; loading?: boolean };

export function useAttachments(sessionId?: string) {
  const [drafts, setDrafts] = useState<Record<string, DraftAttachments>>({});
  const loading = useRef(new Set<string>());
  const draft = sessionId ? drafts[sessionId] : undefined;

  async function add(files?: File[]) {
    if (!sessionId || loading.current.has(sessionId)) return;
    const read = files ? () => readFiles(files) : window.amadeus.pasteAttachments;
    loading.current.add(sessionId);
    setDrafts((current) => ({ ...current, [sessionId]: { files: current[sessionId]?.files ?? empty, loading: true } }));
    try {
      const batch = await read();
      setDrafts((current) => {
        const value = current[sessionId];
        if (!value) return current;
        const combined = [...value.files, ...batch.files];
        const errors = [...batch.errors];
        if (combined.length > MAX_ATTACHMENTS) errors.push(`Можно прикрепить до ${MAX_ATTACHMENTS} файлов.`);
        return { ...current, [sessionId]: { files: combined.slice(0, MAX_ATTACHMENTS), error: [...new Set(errors)].join(' ') } };
      });
    } catch {
      setDrafts((current) => current[sessionId] ? {
        ...current, [sessionId]: { files: current[sessionId].files, error: 'Не удалось прочитать вложения.' },
      } : current);
    } finally {
      loading.current.delete(sessionId);
    }
  }

  function remove(files: Attachment[]) {
    if (!sessionId || !files.length) return;
    setDrafts((current) => {
      const value = current[sessionId];
      if (!value) return current;
      return { ...current, [sessionId]: { ...value, files: value.files.filter((file) => !files.includes(file)), error: undefined } };
    });
  }

  function clear() {
    if (!sessionId) return;
    setDrafts((current) => {
      const next = { ...current };
      delete next[sessionId];
      return next;
    });
  }

  return { files: draft?.files ?? empty, error: draft?.error, loading: draft?.loading, add, remove, clear };
}
