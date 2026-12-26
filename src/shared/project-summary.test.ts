import { expect, it } from 'vitest';
import { batches, summaryPreview } from './project-summary';
import type { Session } from './workspace';

it('limits analysis to completed agent text of one project and splits long turns intact', () => {
  const prompt = '😎'.repeat(14000);
  const turn = { runId: 'a', mode: 'agent', status: 'done', prompt, answer: 'result', attachments: [{type:'text', name:'x', content:'secret'}] } as const;
  const s: Session = { id:'s', projectId:'p', title:'t', updatedAt:'now', providerId:'m', modelId:'m', turns: [
    { ...turn, attachments:[...turn.attachments] }, { ...turn, attachments:[], mode:'chat', prompt:'skip' }, { ...turn, attachments:[], status:'cancelled', prompt:'skip' },
  ] };
  const parts = batches('p', [s, {...s, projectId:'other'}]);
  expect(parts.join('')).toBe(`\nПользователь: ${prompt}\nАгент: result\n`);
  for (const part of parts) {
    expect(part.length).toBeLessThanOrEqual(12000);
    expect(() => encodeURIComponent(part)).not.toThrow();
  }
});

it('only sends the text and the four notes, not switches or paths', () => {
  const input = { action:'project-preview', projectId:'f4b67d11-a260-44f3-9494-2e15c7174675', providerId:'p', modelId:'m', target:'m', parts:['example'], path:'private',
    notes:{ enabled:true, architecture:'', conventions:'', progress:'', plans:'' } };
  const parsed = summaryPreview.parse(input);
  expect(parsed).not.toHaveProperty('path');
  expect(parsed.notes).not.toHaveProperty('enabled');
});
