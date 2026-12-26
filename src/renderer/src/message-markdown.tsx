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

export const MessageCode = memo(function MessageCode({ code, label = 'Код', unfinished = false }: {
  code: string; label?: string; unfinished?: boolean;
}) {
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
      }}><code>{unfinished ? code : <HighlightedCode code={code} language={label === 'Код' ? undefined : label.toLowerCase()} streaming={streaming} />}</code></pre>
    </div>
  );
});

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

const MarkdownBlock = memo(function MarkdownBlock({ text }: { text: string }) {
  return <Markdown
    skipHtml
    remarkPlugins={[remarkGfm]}
    urlTransform={(url, key) => key === 'href' ? parseMessageLink(url)?.href : undefined}
    components={components}
  >{text}</Markdown>;
});

// Preview only. On completion parse the whole document for references, nested lists, etc.
export function previewBlocks(text: string) {
  return scanPreview(text).blocks;
}

type Fence = { marker: string; label?: string };
type Preview = {
  prefix: string; count: number;
  blocks: { text: string; fence?: { label?: string; open: boolean } }[];
  resume?: { source: string; offset: number; start: number; fence: Fence };
};

export function scanPreview(text: string, previous?: Preview): Preview {
  const cached = previous && text.slice(0, previous.prefix.length) === previous.prefix ? previous : undefined;
  const prefix = cached?.prefix ?? '';
  const blocks = cached ? cached.blocks.slice(0, cached.count) : [];
  text = text.slice(prefix.length);
  let count = blocks.length, boundary = 0;
  // Keep complete lines inside an open fence. Always revisit the partial last
  // line: it may become a closing marker (or stop being one) on the next frame.
  const saved = cached?.resume;
  const resume = saved && text.slice(0, saved.offset) === saved.source ? saved : undefined;
  let start = resume?.start ?? 0;
  let fence = resume?.fence;
  if (resume && cached) blocks.push(...cached.blocks.slice(cached.count, -1));
  function paragraph(end: number) {
    const value = text.slice(start, end);
    if (value.trim()) blocks.push({ text: value });
  }
  const lines = /^(?:(`{3,}|~{3,})([^\r\n]*)|[ \t]*)\r?(?:\n|$)/gm;
  lines.lastIndex = resume?.offset ?? 0;
  for (const line of text.matchAll(lines)) {
    const marker = line[1];
    const info = line[2]?.trim();
    const next = line.index + line[0].length;
    if (fence) {
      if (!marker?.startsWith(fence.marker) || info) continue;
      blocks.push({ text: text.slice(start, line.index), fence: { label: fence.label, open: false } });
      fence = undefined;
    } else {
      if (marker && (next === text.length && !line[0].endsWith('\n') || marker[0] === '`' && info.includes('`'))) continue;
      paragraph(line.index);
      if (marker) fence = { marker, label: info.split(/\s+/)[0] || undefined };
    }
    start = next;
    // A closing fence without a newline can still turn into code on the next chunk.
    if (!fence && line[0].endsWith('\n')) {
      boundary = next;
      count = blocks.length;
    }
  }
  if (fence) blocks.push({ text: text.slice(start), fence: { label: fence.label, open: true } });
  else paragraph(text.length);
  const result: Preview = { blocks, count, prefix: prefix + text.slice(0, boundary) };
  if (fence) {
    const offset = text.lastIndexOf('\n') + 1;
    result.resume = { source: text.slice(boundary, offset), offset: offset - boundary, start: start - boundary, fence };
  }
  return result;
}

export const MessageMarkdown = memo(function MessageMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  const cache = useRef<Preview | undefined>(undefined);
  const preview = streaming ? scanPreview(text, cache.current) : undefined;
  useLayoutEffect(() => { cache.current = preview; }, [preview]);
  return (
    <StreamingMessage.Provider value={streaming}><div className="message-markdown">
      {preview ? preview.blocks.map((block, index) => block.fence
        ? <MessageCode key={index} code={block.text} label={block.fence.label} unfinished={block.fence.open} />
        : <MarkdownBlock key={index} text={block.text} />)
        : <MarkdownBlock text={text} />}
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
