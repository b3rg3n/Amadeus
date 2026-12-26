import { expect, it } from 'vitest';
import { readFeed, visibleSessions } from './feed-cache';

it('смена владельца и выход скрывают чужие загрузки, но не локальные чаты', () => {
  const local = { id: 'local' };
  const a = { id: 'first', cacheOwner: 'A', syncKey: 'shared' };
  const b = { id: 'second', cacheOwner: 'B', syncKey: 'shared' };
  const legacy = { id: 'legacy', syncKey: 'old' };
  const incomplete = { id: 'partial', cacheOwner: 'A' };
  const all = [local, a, b, legacy, incomplete];
  const tracked = { legacy: 'run', first: 'run' };
  expect(visibleSessions(all, 'A')).toEqual([local, a, incomplete]);
  expect(visibleSessions(all, 'B', tracked)).toEqual([local, b, legacy]);
  expect(visibleSessions(all, undefined, tracked)).toEqual([local]);
});
const id = '00000000-0000-4000-8000-000000000000';
const row = { id, syncKey: id, revision: '9007199254740993', removed: true, everywhere: true };
it('keeps deletion and exact bigint cursor together', () => {
  const feed = readFeed(JSON.stringify([row]));
  expect(feed.cursor).toBe(row.revision);
  expect(feed.changes.get(id)).toEqual(row);
  expect(() => readFeed(JSON.stringify([row,row]))).toThrow();
  expect(readFeed(null).cursor).toBe('0');
});
