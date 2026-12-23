import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MessageMarkdown, previewBlocks } from './message-markdown';

it('keeps completed preview blocks stable as the tail grows', () => {
  const prefix = 'First\n\nSecond\n\n~~~~ts\nconst x = 1;\n\n~~~\n~~~~\n';
  const blocks = previewBlocks(prefix);
  expect(blocks.map(b => b.text)).toEqual(['First\n', 'Second\n', 'const x = 1;\n\n~~~\n']);
  expect(previewBlocks(prefix + 'more').slice(0, 3)).toEqual(blocks);
});

it('shows unfinished code as inert text until the fence closes', () => {
  const text = 'Intro\n\n```ts\nconst x = "<img>";\n\nmore';
  const html = renderToStaticMarkup(<MessageMarkdown text={text} streaming />);
  expect(html).toContain('&lt;img&gt;');
  expect(html).toContain('more');
  expect(html).not.toContain('hljs-');
  expect(renderToStaticMarkup(<MessageMarkdown text={text} streaming={false} />)).toContain('hljs-keyword');
});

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
