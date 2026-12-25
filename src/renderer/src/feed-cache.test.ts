import { expect, it } from 'vitest';
import { readFeed } from './feed-cache';
const id = '00000000-0000-4000-8000-000000000000';
const row = { id, syncKey: id, revision: '9007199254740993', removed: true, everywhere: true };
it('keeps deletion and exact bigint cursor together', () => {
  const feed = readFeed(JSON.stringify([row]));
  expect(feed.cursor).toBe(row.revision);
  expect(feed.changes.get(id)).toEqual(row);
  expect(() => readFeed(JSON.stringify([row,row]))).toThrow();
  expect(readFeed(null).cursor).toBe('0');
});
