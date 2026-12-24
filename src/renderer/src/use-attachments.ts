/// <reference lib="esnext.typedarrays" />
import { useRef, useState } from 'react';
import { attachmentSize, ATTACHMENT_SIZE_ERROR, decodeAttachment, MAX_ATTACHMENT_BYTES, type Attachment, type AttachmentBatch } from '../../shared/attachment';

const empty: Attachment[] = [];

async function readFiles(files: File[]): Promise<AttachmentBatch> {
  const result: AttachmentBatch = { files: [], errors: [] };
  if (!files.length) result.errors.push('Перетащите файл, чтобы прикрепить его.');
  let remaining = MAX_ATTACHMENT_BYTES;
  for (const file of files) {
    if (remaining === 0) {
      result.errors.push(ATTACHMENT_SIZE_ERROR);
      break;
    }
    try {
      if (file.size > MAX_ATTACHMENT_BYTES) throw new Error(ATTACHMENT_SIZE_ERROR);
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
  const [drafts, setDrafts] = useState<Record<string, DraftAttachments>>({});
  const loading = useRef(new Set<string>());
  const draft = sessionId ? drafts[sessionId] : undefined;

  function attachCode(file: Attachment) {
    if (!sessionId || loading.current.has(sessionId)) throw new Error('Дождитесь загрузки вложений.');
    void add(undefined, file);
  }

  async function add(files?: File[], selection?: Attachment) {
    if (!sessionId || loading.current.has(sessionId)) return;
    const read = selection ? async (): Promise<AttachmentBatch> => ({ files: [selection], errors: [] })
      : files ? () => readFiles(files) : window.amadeus.pasteAttachments;
    loading.current.add(sessionId);
    setDrafts((current) => ({ ...current, [sessionId]: { files: current[sessionId]?.files ?? empty, loading: true } }));
    try {
      const batch = await read();
      setDrafts((current) => {
        const value = current[sessionId];
        if (!value) return current;
        const combined = [...value.files];
        const errors = [...batch.errors];
        let remaining = MAX_ATTACHMENT_BYTES - combined.reduce((size, file) => size + attachmentSize(file), 0);
        for (const file of batch.files) {
          const size = attachmentSize(file);
          if (size > remaining) {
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

  return { files: draft?.files ?? empty, error: draft?.error, loading: draft?.loading, add, attachCode, remove, clear };
}
