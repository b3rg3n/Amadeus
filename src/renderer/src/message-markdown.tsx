import { createContext, memo, useContext, useLayoutEffect, useRef, useState } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { common, createLowlight } from 'lowlight';
import powershell from 'highlight.js/lib/languages/powershell';
import { parseMessageLink } from '../../shared/message-link';

const syntax = createLowlight({ ...common, powershell });
const autoLanguages = ['javascript', 'typescript', 'python', 'bash', 'powershell', 'json', 'xml', 'css', 'sql', 'cpp', 'csharp', 'java', 'rust', 'go'];

type SyntaxNode = ReturnType<typeof syntax.highlight>['children'][number];

function token(node: SyntaxNode, index: number): React.ReactNode {
  if (node.type === 'text') return node.value;
  if (node.type !== 'element') return null;
  const classes = node.properties.className;
  return <span key={index} className={Array.isArray(classes) ? classes.join(' ') : undefined}>{node.children.map(token)}</span>;
}

const HighlightedCode = memo(function HighlightedCode({ code, language, streaming }: {
  code: string; language?: string; streaming: boolean;
}) {
  // Bound repeated parsing during streaming and multi-language detection on history load.
  if (code.length > (streaming ? 8000 : 50000)) return code;
  try {
    if (language) {
      if (!syntax.registered(language)) return code;
      return syntax.highlight(language, code).children.map(token);
    }
    if (streaming || code.length > 6000) return code;
    const result = syntax.highlightAuto(code, { subset: autoLanguages });
    return (result.data?.relevance ?? 0) >= 3 ? result.children.map(token) : code;
  } catch {
    return code;
  }
});

function CopyCode({ text }: { text: string }) {
  const [copyResult, setCopyResult] = useState('');

  async function copy() {
    try {
      await window.amadeus.copyText(text);
      setCopyResult('Скопировано');
    } catch {
      setCopyResult('Не удалось скопировать');
    }
  }

  return <span className="copy-text">
    <button type="button" onClick={() => void copy()}>Копировать код</button>
    {copyResult && <span className="code-copy-status" role="status">{copyResult}</span>}
  </span>;
}

const StreamingMessage = createContext(false);

export function MessageCode({ code, label = 'Код' }: { code: string; label?: string }) {
  const streaming = useContext(StreamingMessage);
  const block = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const wasStreaming = useRef(false);

  useLayoutEffect(() => {
    const element = block.current;
    if (element && (streaming || wasStreaming.current) && follow.current) element.scrollTop = element.scrollHeight;
    wasStreaming.current = streaming;
  }, [code, streaming]);

  return (
    <div className="code-block">
      <div className="code-label">
        <span>{label}</span>
        <CopyCode text={code} />
      </div>
      <pre ref={block} tabIndex={0} aria-label={label} onScroll={(event) => {
        const element = event.currentTarget;
        follow.current = element.scrollHeight - element.clientHeight - element.scrollTop <= 12;
      }}><code><HighlightedCode code={code} language={label === 'Код' ? undefined : label.toLowerCase()} streaming={streaming} /></code></pre>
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

export const MessageMarkdown = memo(function MessageMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  return (
    <StreamingMessage.Provider value={streaming}><div className="message-markdown">
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        urlTransform={(url, key) => key === 'href' ? parseMessageLink(url)?.href : undefined}
        components={components}
      >
        {text}
      </Markdown>
    </div></StreamingMessage.Provider>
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
