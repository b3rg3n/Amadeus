import { z } from 'zod';

export const MAX_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_TEXT_LENGTH = 128 * 1024;

const imageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const attachmentName = z.string().min(1).max(255);
const attachmentSchema = z.discriminatedUnion('type', [
  z.object({ name: attachmentName, type: z.literal('text'), content: z.string().max(MAX_TEXT_LENGTH) }),
  z.object({
    name: attachmentName,
    type: z.enum([...imageTypes, 'application/pdf']),
    content: z.string().min(4).max(Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4).pipe(z.base64()),
  }),
]);
export const attachmentsSchema = z.array(attachmentSchema).max(MAX_ATTACHMENTS);
export type Attachment = z.infer<typeof attachmentSchema>;
export type AttachmentBatch = { files: Attachment[]; errors: string[] };

export function decodeAttachment(name: string, bytes: Uint8Array, toBase64: (bytes: Uint8Array) => string): Attachment {
  if (bytes.length > MAX_ATTACHMENT_BYTES) throw new Error('Максимальный размер файла — 5 МБ.');
  if (!attachmentName.safeParse(name).success) throw new Error('Недопустимое имя файла.');

  const header = new TextDecoder().decode(bytes.subarray(0, 12));
  const type = pngSignature.every((byte, index) => bytes[index] === byte) ? 'image/png'
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'image/jpeg'
    : header.startsWith('GIF87a') || header.startsWith('GIF89a') ? 'image/gif'
    : header.startsWith('RIFF') && header.slice(8) === 'WEBP' ? 'image/webp'
    : header.startsWith('%PDF-') ? 'application/pdf'
    : undefined;
  if (type) return { name, type, content: toBase64(bytes) };

  let content: string | undefined;
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* Binary data. */ }
  if (content === undefined || /[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(content)) {
    throw new Error('Поддерживаются текстовые файлы UTF-8, PDF и изображения PNG, JPEG, GIF, WebP.');
  }
  if (bytes.length > MAX_TEXT_LENGTH) throw new Error('Максимальный размер текстового файла — 128 КБ.');
  return { name, type: 'text', content };
}
