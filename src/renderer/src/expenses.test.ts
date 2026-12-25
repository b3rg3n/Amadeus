import { expect, it } from 'vitest';
import { mergeEntries } from './billing-history';
import { report } from './expense-report';
import { expenseRows } from '../../shared/account-data';

const row = {id:'one', createdAt:'2026-03-01T12:00:00+00:00', model:'demo', inputTokens:15};
it('дозагружает цену без повторного учёта токенов и списаний', () => {
  const incoming = expenseRows.parse([{...row, cost: 2.75, outputTokens:null}]);
  const rows = mergeEntries(mergeEntries([row], incoming), incoming);
  expect(report(rows)).toMatchObject({input:15,sum:2.75,missing:0});
});
it('не считает отсутствующую цену бесплатным запросом', () => {
  const summary = report([row, {...row,id:'two',cost:0}]);
  expect(summary.missing).toBe(1);
  expect(summary.daily.size).toBe(1);
});
