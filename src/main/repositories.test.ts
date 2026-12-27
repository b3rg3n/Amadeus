import { it, expect } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repositories, repositoryPath } from './repositories';
import { git } from './commit';
import { gitInfo } from './git-ci';

it('routes branch queries to three sibling repositories without a parent .git', async () => {
  const root = await mkdtemp(join(tmpdir(),'amadeus-git-'));
  try {
    const names = ['api','desktop','mobile'];
    await mkdir(join(root,'other'));
    for (const name of names) await git(root, ['init','-b',name,name]);
    expect(await repositories(root)).toEqual(names);
    for (const name of names) expect((await gitInfo(repositoryPath(root,name))).current).toBe(name);
    await writeFile(join(root,'other','.git'),'gitdir: ../example');
    expect(await repositories(root)).toContain('other');
  } finally { await rm(root,{recursive:true,force:true}); }
});

it('rejects arbitrary paths from IPC', () => {
  for (const name of ['..','../desktop','..\\desktop','C:desktop','a/b',null]) {
    expect(() => repositoryPath(tmpdir(),name)).toThrow();
  }
});
