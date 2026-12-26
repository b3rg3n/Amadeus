import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ChatIndicator } from './chat-transfer';
import type { ChatTransfer } from '../../shared/account';

it('shows progress, failure and retry, then hides even with stale queue data', () => {
  const render = (progress: ChatTransfer['progress']) => renderToStaticMarkup(<ChatIndicator waiting
    event={{ id: 'chat', owner: 'owner', direction: 'upload', progress }} />);
  expect(renderToStaticMarkup(<ChatIndicator />)).toBe('');
  const queued = renderToStaticMarkup(<ChatIndicator waiting />);
  const remote = renderToStaticMarkup(<ChatIndicator download />);
  expect(queued).toContain('В очереди на отправку');
  expect(remote).toContain('для загрузки из облака');
  expect(queued + remote).not.toContain('stroke-dashoffset');
  expect(renderToStaticMarkup(<ChatIndicator error="Локальная история новее" />)).toContain('failed');
  expect(render(0.25)).toContain('stroke-dashoffset="75"');
  expect(render('error')).toContain('<path');
  expect(render(0.5)).toContain('syncing');
  expect(render('done')).toBe('');
});
