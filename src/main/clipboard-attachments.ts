import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clipboard } from 'electron';
import { decodeAttachment, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, type AttachmentBatch } from '../shared/attachment';

export async function readClipboardAttachments(): Promise<AttachmentBatch> {
  const mime = 'text/uri-list';
  const items = await clipboard.read();
  const item = items.find(({ types }) => types.includes(mime));
  const result: AttachmentBatch = { files: [], errors: [] };
  if (!item) return result;

  const urls = (await (await item.getType(mime)).text()).split(/\r?\n/).filter((line) => line.startsWith('file://'));
  if (urls.length > MAX_ATTACHMENTS) result.errors.push(`Можно прикрепить до ${MAX_ATTACHMENTS} файлов.`);
  for (const url of urls.slice(0, MAX_ATTACHMENTS)) {
    let name = 'Файл';
    try {
      const path = fileURLToPath(url);
      name = basename(path) || name;
      const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        if (!info.isFile()) throw new Error('Можно прикрепить только файл.');
        if (info.size > MAX_ATTACHMENT_BYTES) throw new Error('Максимальный размер файла — 5 МБ.');
        const buffer = Buffer.alloc(info.size + 1);
        let offset = 0;
        while (offset < buffer.length) {
          const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        if (offset !== info.size) throw new Error('Файл изменился во время чтения.');
        result.files.push(decodeAttachment(name, buffer.subarray(0, offset), () => buffer.toString('base64', 0, offset)));
      } finally {
        await file.close();
      }
    } catch (error) {
      const message = error instanceof Error && !('code' in error) ? error.message : 'Не удалось прочитать файл.';
      result.errors.push(`${name}: ${message}`);
    }
  }
  return result;
}
