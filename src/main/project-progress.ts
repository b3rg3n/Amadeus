import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { notesSchema } from '../shared/account-data';
import type { Notes } from '../shared/project-summary';
import type { KeyEncryption } from './provider-key-store';

type Scope = { owner?: string; projectId: string; providerId: string; target: string; baseURL: string };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const schema = z.object({ seed: z.string(), steps: z.array(z.object({ id: z.string(), draft: notesSchema })) });
type Chain = z.infer<typeof schema>;
type Preview = { action: 'project-preview'; notes: Notes; parts: readonly string[]; reset?: boolean };
type Step = { action: 'project-summary'; ticket: string; text: string };
type Plan = { key: string; ticket: string; ids: string[]; chain: Chain; draft: Notes; persistent: boolean };

// Only a contiguous prefix can be reused: every response becomes the next prompt.
function resume(saved: Chain | undefined, notes: Notes, ids: string[]): Chain {
  const seed = hash(notes);
  if (saved) {
    let count = 0;
    while (count < saved.steps.length && saved.steps[count].id === ids[count]) count++;
    const steps = saved.steps.slice(0, count);
    // The user may already have applied an intermediate or final draft.
    if (saved.seed === seed || steps.some(step => hash(step.draft) === seed))
      return { seed: saved.seed, steps };
  }
  return { seed, steps: [] };
}

export class ProjectProgress {
  private busy = false;
  private plan?: Plan;
  private volatile = new Map<string, Chain>();
  constructor(private dir: string, private encryption: KeyEncryption) {}

  async run(scope: Scope, request: Preview | Step, check: () => void,
    analyze: (text: string, notes: Notes) => Promise<Notes>) {
    if (this.busy) throw Error('Analysis in progress');
    this.busy = true;
    try {
      const key = hash([1, scope.owner, scope.projectId, scope.providerId, scope.baseURL, scope.target]);
      const path = join(this.dir, `project-progress-${key}.bin`);
      check();
      if (request.action === 'project-preview') {
        const persistent = !!scope.owner && await this.encryption.isAsyncEncryptionAvailable();
        check();
        if (request.reset) {
          if (scope.owner) await rm(path, { force: true });
          this.volatile.delete(key);
          if (this.plan?.key === key) this.plan = undefined;
        }
        let saved = this.volatile.get(key);
        if (persistent && !saved) {
          const data = await readFile(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
          if (data) saved = schema.parse(JSON.parse((await this.encryption.decryptStringAsync(data)).result));
        }
        check();
        const ids = request.parts.map(hash);
        const chain = resume(saved, request.notes, ids);
        const draft = chain.steps.at(-1)?.draft ?? request.notes;
        this.plan = { key, ticket: randomUUID(), ids, chain, draft, persistent };
      } else {
        const plan = this.plan;
        if (!plan || plan.key !== key || plan.ticket !== request.ticket ||
          plan.ids[plan.chain.steps.length] !== hash(request.text)) throw Error('Refresh preview');
        const draft = notesSchema.parse(await analyze(request.text, plan.draft));
        check();
        const chain = { seed: plan.chain.seed, steps: [...plan.chain.steps, { id: hash(request.text), draft }] };
        let persistent = plan.persistent;
        if (persistent) {
          try {
            const data = await this.encryption.encryptStringAsync(JSON.stringify(chain));
            if (!data.length) throw Error('Empty checkpoint');
            check();
            await writeFile(path + '.tmp', data);
            check();
            await rename(path + '.tmp', path);
            this.volatile.delete(key);
          } catch { persistent = false; }
        }
        check();
        if (!persistent) this.volatile.set(key, chain);
        this.plan = { ...plan, ticket: randomUUID(), draft, chain, persistent };
      }
      const { ticket, chain, persistent, draft } = this.plan;
      return { signedIn: !!scope.owner, summary: draft, projectProgress: { ticket, next: chain.steps.length, persistent } };
    } finally { this.busy = false; }
  }
}
