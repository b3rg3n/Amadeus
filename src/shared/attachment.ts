import { z } from 'zod';

export const MAX_ATTACHMENT_BYTES = 40 * 1024 * 1024;
export const ATTACHMENT_SIZE_ERROR = 'Вложения превышают общий лимит сообщения (40 МиБ).';

const imageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
const audioTypes = ['audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/flac', 'audio/mp4'] as const;
export const mediaKindSchema = z.enum(['image', 'document', 'audio']);
export type MediaKind = z.infer<typeof mediaKindSchema>;
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const attachmentName = z.string().min(1).max(255);
const textEncoder = new TextEncoder();
const cloudMeta = {
  mediaOwner: z.uuid().optional(),
  mediaId: z.uuid().optional(),
  size: z.number().int().nonnegative().optional(),
  sha256: z.string().regex(/^[0-9A-F]{64}$/).optional(),
};
const attachmentSchema = z.discriminatedUnion('type', [
  z.object({ name: attachmentName, type: z.literal('text'), localId: z.uuid().optional(), content: z.string().max(MAX_ATTACHMENT_BYTES), ...cloudMeta }),
  z.object({
    name: attachmentName,
    type: z.enum([...imageTypes, ...audioTypes, 'application/pdf', 'application/octet-stream']),
    content: z.string().min(4).max(Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4).pipe(z.base64()),
    ...cloudMeta,
  }),
  z.object({
    name: attachmentName,
    type: z.literal('cloud'),
    mediaId: z.uuid(),
    kind: mediaKindSchema,
    contentType: z.string().min(1).max(128),
    size: z.number().int().nonnegative(),
    sha256: z.string().regex(/^[0-9A-F]{64}$/),
  }),
]);
export type Attachment = z.infer<typeof attachmentSchema>;
export type AttachmentBatch = { files: Attachment[]; errors: string[] };

export function attachmentKind(file: Attachment): MediaKind {
  if (file.type === 'cloud') return file.kind;
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('audio/')) return 'audio';
  return 'document';
}

export function attachmentSize(file: Attachment): number {
  if (file.type === 'cloud') return 128 + textEncoder.encode(file.name).length;
  // Account for the file entry itself, even for empty text files.
  return 128 + textEncoder.encode(file.name).length + (file.type === 'text' ? textEncoder.encode(file.content).length : file.content.length / 4 * 3 - (file.content.endsWith('==') ? 2 : file.content.endsWith('=') ? 1 : 0));
}

export const attachmentsSchema = z.array(attachmentSchema).refine(
  (files) => files.reduce((size, file) => size + attachmentSize(file), 0) <= MAX_ATTACHMENT_BYTES,
  ATTACHMENT_SIZE_ERROR,
);

export function decodeAttachment(name: string, bytes: Uint8Array, toBase64: (bytes: Uint8Array) => string): Exclude<Attachment, {type: 'cloud'}> {
  if (bytes.length > MAX_ATTACHMENT_BYTES) throw new Error(ATTACHMENT_SIZE_ERROR);
  if (!attachmentName.safeParse(name).success) throw new Error('Недопустимое имя файла.');

  const header = new TextDecoder().decode(bytes.subarray(0, 16));
  const type = pngSignature.every((byte, index) => bytes[index] === byte) ? 'image/png'
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'image/jpeg'
    : header.startsWith('GIF87a') || header.startsWith('GIF89a') ? 'image/gif'
    : header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP' ? 'image/webp'
    : header.startsWith('RIFF') && header.slice(8, 12) === 'WAVE' ? 'audio/wav'
    : header.startsWith('ID3') ? 'audio/mpeg'
    : header.startsWith('OggS') ? 'audio/ogg'
    : header.startsWith('fLaC') ? 'audio/flac'
    : header.length >= 12 && header.slice(4, 8) === 'ftyp' && header.slice(8, 12) === 'M4A ' ? 'audio/mp4'
    : header.startsWith('%PDF-') ? 'application/pdf'
    : undefined;
  if (type) return { name, type, content: toBase64(bytes) };

  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  try {
    const content = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    if (!/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(content)) return { name, type: 'text', content };
  } catch { /* Binary data. */ }
  if (bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 &&
      (bytes[1] & 0x18) !== 0x08 && (bytes[1] & 0x06) !== 0x00 &&
      (bytes[2] & 0xf0) !== 0xf0 && (bytes[2] & 0x0c) !== 0x0c) {
    return { name, type: 'audio/mpeg', content: toBase64(bytes) };
  }
  return { name, type: 'application/octet-stream', content: toBase64(bytes) };
}
