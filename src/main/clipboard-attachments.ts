import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clipboard } from 'electron';
import { attachmentSize, ATTACHMENT_SIZE_ERROR, decodeAttachment, MAX_ATTACHMENT_BYTES, type AttachmentBatch } from '../shared/attachment';

export async function readClipboardAttachments(offer?: (path: string) => Promise<AttachmentBatch>): Promise<AttachmentBatch> {
  const mime = 'text/uri-list';
  const items = await clipboard.read();
  const item = items.find(({ types }) => types.includes(mime));
  const result: AttachmentBatch = { files: [], errors: [] };
  if (!item) return result;

  const urls = (await (await item.getType(mime)).text()).split(/\r?\n/).filter((line) => line.startsWith('file://'));
  let remaining = MAX_ATTACHMENT_BYTES;
  for (const url of urls) {
    if (remaining === 0) {
      result.errors.push(ATTACHMENT_SIZE_ERROR);
      break;
    }
    let name = 'Файл';
    try {
      const path = fileURLToPath(url);
      name = basename(path) || name;
      const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        if (!info.isFile()) throw new Error('Можно прикрепить только файл.');
        if (offer && info.size + 128 + Buffer.byteLength(name) > remaining) {
          const local = await offer(path);
          result.files.push(...local.files);
          result.errors.push(...local.errors);
          continue;
        }
        if (info.size > MAX_ATTACHMENT_BYTES) throw new Error(ATTACHMENT_SIZE_ERROR);
        const buffer = Buffer.alloc(info.size + 1);
        let offset = 0;
        while (offset < buffer.length) {
          const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        if (offset !== info.size) throw new Error('Файл изменился во время чтения.');
        const attachment = decodeAttachment(name, buffer.subarray(0, offset), () => buffer.toString('base64', 0, offset));
        const size = attachmentSize(attachment);
        if (size > remaining) throw new Error(ATTACHMENT_SIZE_ERROR);
        result.files.push(attachment);
        remaining -= size;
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
