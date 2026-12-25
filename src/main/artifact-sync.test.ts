import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import { Shelf } from './artifacts';
import { initial } from '../shared/artifacts';

function fixture(cleanup: (fn: () => void) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'art-sync-'));
  cleanup(() => rmSync(dir, { recursive: true }));
  return new Shelf(join(dir, 'test.json'));
}
it('отправляет один снимок на работу только из завершённого запуска', async ({onTestFinished}) => {
  const shelf = fixture(onTestFinished);
  const run = randomUUID();
  shelf.save(initial, undefined, undefined, randomUUID());
  shelf.save(initial, undefined, undefined, run);
  const b = shelf.list()[1];
  shelf.save({...initial, name:'V2'}, b.id, b.revision, run);
  const send = vi.fn(async () => randomUUID());
  await shelf.afterAnswer(run, send);
  await shelf.afterAnswer(run, send);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith({...initial, name:'V2'});
  expect(shelf.list()[1].snapshot).toBeTruthy();
});
it('сбой и запоздалый ответ не помечают новую версию отправленной', async ({onTestFinished}) => {
  const shelf = fixture(onTestFinished);
  const run = randomUUID();
  shelf.save(initial, undefined, undefined, run);
  await shelf.afterAnswer(run, async () => { throw Error('offline'); });
  const b = shelf.list()[0];
  expect(b.snapshot).toBeUndefined();
  await shelf.upload(b.id, b.revision, async () => {
    shelf.save({...initial,name:'V3'}, b.id, b.revision, randomUUID());
    return randomUUID();
  });
  expect(shelf.list()[0].snapshot).toBeUndefined();
  expect(shelf.pendingIds()).toEqual([]);
});

it('отделяет артефакт и не откатывает его при повторном открытии',({onTestFinished})=>{
  const dir=mkdtempSync(join(tmpdir(),'art-chat-'));
  onTestFinished(()=>rmSync(dir,{recursive:true,force:true}));
  const src=new Shelf(join(dir,'source.json'),'origin');
  const run=randomUUID();
  const write={op:'write',path:'index.html',content:'first'};
  const {id}=JSON.parse(src.tool(JSON.stringify(write),run));
  expect(src.available(randomUUID())).toHaveLength(0);
  const dest=new Shelf(join(dir,'dest.json'),'dedicated');
  dest.fork(src.list()[0]);
  expect(JSON.parse(dest.tool(JSON.stringify(write),randomUUID())).error).toBeTruthy();
  dest.tool(JSON.stringify({...write,id,content:'updated'}),randomUUID());
  dest.fork(src.list()[0]);
  expect(dest.list()[0].draft?.value.files[0].content).toBe('updated');
});
