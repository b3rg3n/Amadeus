import { z } from 'zod';

export const sourcePath = z.string().max(96).regex(/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\.(html|css|js|json|txt)$/);
export const source = z.object({ path: sourcePath, content: z.string().max(250000).refine(s => !s.includes('\0')) });
export const bundle = z.object({ name: z.string().trim().min(1).max(120), files: z.array(source).min(1).max(32) })
  .refine(({ files }) => files.some(f => f.path === 'index.html') && files.reduce((n, f) => n + f.content.length, 0) <= 250000
    && new Set(files.map(f => f.path.toLowerCase())).size === files.length);
export type Bundle = z.infer<typeof bundle>;
export const version = z.object({ value: bundle, runId: z.uuid().optional(), date: z.number() });
export const book = z.object({ id: z.uuid(), revision: z.uuid(), snapshot: z.uuid().optional(), draft: version.optional(), versions: z.array(version).max(20) });
export type Book = z.infer<typeof book>;
export const listing = z.object({ id: z.uuid(), name: z.string() });
export type Listing = z.infer<typeof listing>;
const scope = z.object({ owner: z.uuid().optional(), sessionId: z.uuid() });
export const artifactCommand = z.discriminatedUnion('op', [
  scope.extend({ op: z.literal('list') }),
  scope.extend({ op: z.literal('save'), id: z.uuid().optional(), revision: z.uuid().optional(), value: bundle }),
  scope.extend({ op: z.literal('preview'), token: z.uuid(), value: bundle }),
  scope.extend({ op: z.literal('close'), token: z.uuid() }),
  scope.extend({ op: z.literal('bounds'), token: z.uuid(), rect: z.object({ x:z.number(), y:z.number(), width:z.number(), height:z.number() }).nullable() }),
  scope.extend({ op: z.literal('upload'), id: z.uuid(), revision: z.uuid() }),
  scope.extend({ op: z.literal('auto'), enabled: z.boolean() }),
  scope.extend({ op: z.literal('focus'), id: z.uuid() }),
  scope.extend({ op: z.literal('cloud'), offset: z.int().nonnegative() }),
  scope.extend({ op: z.literal('import'), id: z.uuid() }),
]);
export type ArtifactCommand = z.infer<typeof artifactCommand>;
export type ArtifactResult = { chat?: import('./workspace').Session; auto?: boolean; pending?: string[]; books?: Book[]; list?: Listing[]; id?: string };
export const initial: Bundle = { name: 'Новый артефакт', files: [
  { path: 'index.html', content: '<!doctype html>\n<meta charset="utf-8">\n<link rel="stylesheet" href="style.css">\n<h1>Amadeus</h1>\n<script src="script.js"></script>' },
  { path: 'style.css', content: 'body { font: 16px system-ui; padding: 2rem; }' },
  { path: 'script.js', content: '' },
] };
