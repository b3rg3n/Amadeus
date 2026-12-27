import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { draftKey, draftPrefix } from './text-drafts';
import { forgetAttachments, readAttachments, saveAttachments } from './attachment-drafts';

const image = { name: 'image.png', type: 'image/png', content: 'iVBORw0KGgo=' } as const;

it('restores a picture without a text draft after renderer reload and clears sent files', async () => {
  const key = draftKey('picture');
  await saveAttachments(key, [image]);
  vi.resetModules();
  const restored = await import('./attachment-drafts');
  expect(await restored.readAttachments(key)).toEqual([image]);
  await restored.saveAttachments(key, []);
  expect(await readAttachments(key)).toEqual([]);
});

it('isolates owners and removes only the deleted session across owners', async () => {
  const local = draftKey('a');
  const account = draftKey('a', 'user');
  const other = draftKey('ab');
  await saveAttachments(local, [image]);
  expect(await readAttachments(account)).toEqual([]);
  await saveAttachments(account, [image]);
  await saveAttachments(other, [image]);
  await forgetAttachments(draftPrefix('a'));
  expect(await readAttachments(local)).toEqual([]);
  expect(await readAttachments(account)).toEqual([]);
  expect(await readAttachments(other)).toEqual([image]);
});
