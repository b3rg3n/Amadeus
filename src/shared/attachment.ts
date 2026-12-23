import { z } from 'zod';

export const MAX_ATTACHMENT_BYTES = 40 * 1024 * 1024;
export const ATTACHMENT_SIZE_ERROR = 'Вложения превышают общий лимит сообщения (40 МБ с учётом кодирования).';

const imageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const attachmentName = z.string().min(1).max(255);
const textEncoder = new TextEncoder();
const attachmentSchema = z.discriminatedUnion('type', [
  z.object({ name: attachmentName, type: z.literal('text'), content: z.string().max(MAX_ATTACHMENT_BYTES) }),
  z.object({
    name: attachmentName,
    type: z.enum([...imageTypes, 'application/pdf', 'application/octet-stream']),
    content: z.string().min(4).max(MAX_ATTACHMENT_BYTES).pipe(z.base64()),
  }),
]);
export type Attachment = z.infer<typeof attachmentSchema>;
export type AttachmentBatch = { files: Attachment[]; errors: string[] };

export function attachmentSize(file: Attachment): number {
  // Account for the file entry itself, even for empty text files.
  return 128 + textEncoder.encode(file.name).length + (file.type === 'text' ? textEncoder.encode(file.content).length : file.content.length);
}

export const attachmentsSchema = z.array(attachmentSchema).refine(
  (files) => files.reduce((size, file) => size + attachmentSize(file), 0) <= MAX_ATTACHMENT_BYTES,
  ATTACHMENT_SIZE_ERROR,
);

export function decodeAttachment(name: string, bytes: Uint8Array, toBase64: (bytes: Uint8Array) => string): Attachment {
  if (bytes.length > MAX_ATTACHMENT_BYTES) throw new Error(ATTACHMENT_SIZE_ERROR);
  if (!attachmentName.safeParse(name).success) throw new Error('Недопустимое имя файла.');

  const header = new TextDecoder().decode(bytes.subarray(0, 12));
  const type = pngSignature.every((byte, index) => bytes[index] === byte) ? 'image/png'
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'image/jpeg'
    : header.startsWith('GIF87a') || header.startsWith('GIF89a') ? 'image/gif'
    : header.startsWith('RIFF') && header.slice(8) === 'WEBP' ? 'image/webp'
    : header.startsWith('%PDF-') ? 'application/pdf'
    : undefined;
  if (type) return { name, type, content: toBase64(bytes) };

  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  try {
    const content = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    if (!/[\x00-\x08\x0B\x0E-\x1F]/.test(content)) return { name, type: 'text', content };
  } catch { /* Binary data. */ }
  return { name, type: 'application/octet-stream', content: toBase64(bytes) };
}
