import { expect, it } from 'vitest';
import { parseMessageLink } from './message-link';

it('разрешает абсолютные ссылки HTTP и HTTPS', () => {
  expect(parseMessageLink('https://example.invalid/docs')?.href).toBe('https://example.invalid/docs');
  expect(parseMessageLink('http://example.invalid')?.href).toBe('http://example.invalid/');
});

it('отклоняет схемы ОС, относительные ссылки и замаскированные адреса', () => {
  const invalid = [
    'file:///C:/Windows', 'javascript:alert(1)', 'data:text/html,test', 'ms-settings:privacy',
    '//example.invalid', '/docs', 'https://name:password@example.invalid',
    'https://example.invalid\\other', 'https://exa\nmple.invalid', null,
  ];
  for (const value of invalid) expect(parseMessageLink(value)).toBeUndefined();
});
