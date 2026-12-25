import { z } from 'zod';
import { notesSchema } from './account-data';
import type { Session } from './workspace';

export const summaryRequest = z.object({ action: z.literal('project-summary'), providerId: z.string().min(1),
  modelId: z.string().min(1), target: z.string().min(1), notes: notesSchema, text: z.string().min(1).max(12000) });
export type Notes = z.infer<typeof notesSchema>;
export type Destination = Pick<z.infer<typeof summaryRequest>, 'providerId' | 'modelId' | 'target'> & { name: string };

export function batches(projectId: string, sessions: Session[]) {
  const result: string[] = [];
  let part = '';
  for (const session of sessions.filter(s => s.projectId === projectId).sort((a,b) => a.updatedAt.localeCompare(b.updatedAt))) {
    for (const t of session.turns) {
      if (t.mode !== 'agent' || t.status !== 'done') continue;
      let line = `\nПользователь: ${t.prompt}\nАгент: ${t.answer}\n`;
      while (line) {
        let n = Math.min(line.length, 12000 - part.length);
        if (n < line.length && /[\uD800-\uDBFF]/.test(line[n-1])) n--;
        part += line.slice(0,n); line = line.slice(n);
        if (line || part.length === 12000) { result.push(part); part = ''; }
      }
    }
  }
  if (part) result.push(part);
  return result;
}
