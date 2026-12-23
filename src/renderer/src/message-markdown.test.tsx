import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MessageMarkdown } from './message-markdown';

function render(language: string, code: string, streaming = false) {
  const text = ['```' + language, code, '```'].join('\n');
  return renderToStaticMarkup(<MessageMarkdown text={text} streaming={streaming} />);
}

it('highlights streamed TypeScript while keeping HTML in strings inert', () => {
  const html = render('TS', 'const example = "<img src=x>";', true);
  expect(html).toContain('hljs-keyword');
  expect(html).toContain('hljs-string');
  expect(html).toContain('&lt;img src=x&gt;');
  expect(html).not.toContain('<img');
});

it('keeps unknown languages readable and detects unlabelled code after streaming', () => {
  const code = 'def greet(name):\n    print("hello", name)\n    return True';
  expect(render('unknown', code)).not.toContain('hljs-');
  expect(render('', code, true)).not.toContain('hljs-');
  expect(render('', code)).toContain('hljs-keyword');
});
