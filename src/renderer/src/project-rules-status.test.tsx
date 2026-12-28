import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ProjectRulesStatus } from './project-rules-status';

it('shows nested scopes even without root rules, including disabled and partial states', () => {
  const path = `${'long-directory/'.repeat(32)}AGENTS.md`;
  const rules = { hasProject: true, fileName: null, tokenEstimate: 0, truncated: false,
    enabled: true, partial: true, nested: [path] };
  const html = renderToStaticMarkup(<ProjectRulesStatus rules={rules} />);
  expect(html).toContain(path);
  expect(html).toContain('при обращении');
  expect(html).toContain('неполный');
  expect(html).not.toContain('не найдены');
  expect(renderToStaticMarkup(<ProjectRulesStatus rules={{ ...rules, enabled: false }} />)).toContain('выключены');
});
