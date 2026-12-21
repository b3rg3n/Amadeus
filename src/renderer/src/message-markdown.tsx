import { memo, useState } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { parseMessageLink } from '../../shared/message-link';

export function MessageCode({ code, label = 'Код' }: { code: string; label?: string }) {
  const [copyResult, setCopyResult] = useState('');

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyResult('Скопировано');
    } catch {
      setCopyResult('Не удалось скопировать');
    }
  }

  return (
    <div className="code-block">
      <div className="code-label">
        <span>{label}</span>
        <button type="button" onClick={() => void copyCode()}>Копировать код</button>
      </div>
      <pre tabIndex={0} aria-label={label}><code>{code}</code></pre>
      {copyResult && <p className="code-copy-status" role="status">{copyResult}</p>}
    </div>
  );
}

const components: Components = {
  a: ({ href, children }) => href ? <MessageLink href={href}>{children}</MessageLink> : <span>{children}</span>,
  img: ({ alt }) => <span>{alt ? `[Изображение: ${alt}]` : '[Изображение]'}</span>,
  pre: ({ node }) => {
    const code = node?.children[0];
    if (code?.type !== 'element') return null;
    const language = code.properties.className;
    const label = Array.isArray(language) ? language.find((name) => String(name).startsWith('language-')) : undefined;
    const content = code.children.map((child) => child.type === 'text' ? child.value : '').join('');
    return <MessageCode label={label ? String(label).slice('language-'.length) : undefined} code={content} />;
  },
  table: ({ children }) => <div className="markdown-table" tabIndex={0} aria-label="Таблица"><table>{children}</table></div>,
};

export const MessageMarkdown = memo(function MessageMarkdown({ text }: { text: string }) {
  return (
    <div className="message-markdown">
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        urlTransform={(url, key) => key === 'href' ? parseMessageLink(url)?.href : undefined}
        components={components}
      >
        {text}
      </Markdown>
    </div>
  );
});

function MessageLink({ href, children }: { href: string; children: React.ReactNode }) {
  const [failed, setFailed] = useState(false);

  return (
    <>
      <a href={href} onClick={(event) => {
        event.preventDefault();
        setFailed(false);
        void window.amadeus.openMessageLink(href).catch(() => setFailed(true));
      }}>{children}</a>
      {failed && <span role="status"> Не удалось открыть ссылку.</span>}
    </>
  );
}
