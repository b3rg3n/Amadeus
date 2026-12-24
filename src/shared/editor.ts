import { z } from 'zod';

export const documentRequest = z.object({ projectId: z.uuid(), path: z.string().min(1).max(4096) });
export const directoryRequest = documentRequest.extend({ path: z.string().max(4096), cursor: z.number().int().nonnegative().optional() });
export const saveRequest = documentRequest.extend({ expectedVersion: z.string().regex(/^[a-f0-9]{64}$/), text: z.string().max(2097152), normalize: z.boolean().optional() });
export type SaveRequest = z.infer<typeof saveRequest>;
export type DirectoryRequest = z.infer<typeof directoryRequest>;
export type DocumentRequest = z.infer<typeof documentRequest>;
export type DirectoryPage = { entries: { name: string; directory: boolean }[]; next?: number };
export type EditorDocument = DocumentRequest & {
  text: string; version: string; bom: boolean; eol: 'LF' | 'CRLF' | 'CR' | 'mixed' | 'none';
};
