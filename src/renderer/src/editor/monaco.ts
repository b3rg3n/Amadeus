// Load the translation table before Monaco evaluates its localized strings.
import 'monaco-editor/esm/nls.messages.ru.js';
import 'monaco-editor/esm/vs/editor/edcore.main.js';
import 'monaco-editor/esm/vs/basic-languages/csharp/csharp.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js';
import 'monaco-editor/esm/vs/language/typescript/monaco.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/yaml/yaml.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/xml/xml.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/sql/sql.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/powershell/powershell.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/python/python.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/html/html.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/css/css.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js';
import 'monaco-editor/esm/vs/language/json/monaco.contribution.js';
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker.js?worker';
import { Documents } from './documents';
import CoreWorker from 'monaco-editor/esm/vs/editor/editor.worker.js?worker';
import TypeScriptWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker.js?worker';
import { editor, Uri } from 'monaco-editor/esm/vs/editor/editor.api.js';

globalThis.MonacoEnvironment = {
  getWorker(_, label) {
    if (label === 'json') return new JsonWorker();
    return label === 'typescript' || label === 'javascript'
      ? new TypeScriptWorker() : new CoreWorker();
  },
};

editor.defineTheme('amadeus', {
  base: 'vs-dark', inherit: true,
  colors: {
    'editor.background': '#101114', 'editor.foreground': '#e5e7eb',
    'editorCursor.foreground': '#ff899e', 'editor.selectionBackground': '#642337',
    'editor.lineHighlightBackground': '#1b1c22', 'editorLineNumber.activeForeground': '#ff899e',
    'focusBorder': '#bb2847',
  },
  rules: [
    { token: 'string.key.json', foreground: '85caff' },
    { token: 'string.value.json', foreground: '94dda3' },
    { token: 'keyword', foreground: 'ff899e' },
    { token: 'string', foreground: '94dda3' },
    { token: 'number', foreground: '85caff' },
    { token: 'comment', foreground: '9499a9', fontStyle: 'italic' },
  ],
});

export function openDiff(host: HTMLElement, path: string, before: string, after: string, failed: () => void) {
  const id = crypto.randomUUID();
  const uri = (side: string) => Uri.from({ scheme: 'amadeus-diff', authority: id, path: `/${side}/${path}` });
  const original = editor.createModel(before, undefined, uri('before'));
  let modified: editor.ITextModel | undefined;
  let view: editor.IStandaloneDiffEditor | undefined;
  function dispose() {
    view?.dispose();
    modified?.dispose();
    original.dispose();
  }
  try {
    modified = editor.createModel(after, undefined, uri('after'));
    view = editor.createDiffEditor(host, {
      theme: 'amadeus', automaticLayout: true, readOnly: true, originalEditable: false,
      renderSideBySide: true, useInlineViewWhenSpaceIsLimited: true, renderSideBySideInlineBreakpoint: 780,
      renderMarginRevertIcon: false, ignoreTrimWhitespace: false, renderIndicators: true,
      minimap: { enabled: false }, scrollBeyondLastLine: false, links: false,
      wordWrap: 'on', diffWordWrap: 'on', renderValidationDecorations: 'off',
      scrollbar: { alwaysConsumeMouseWheel: false }, fontFamily: 'Consolas, monospace', fontSize: 13,
    });
    const listener = view.onDidUpdateDiff(() => {
      const changes = view?.getLineChanges();
      if (!changes) return;
      listener.dispose();
      if (!changes.length && before !== after) failed();
      else view?.revealFirstDiff();
    });
    view.setModel({ original, modified });
    return () => { listener.dispose(); dispose(); };
  } catch (error) {
    dispose();
    throw error;
  }
}

export function openScratch(host: HTMLElement) {
  const model = editor.createModel('', 'typescript', Uri.parse('inmemory://amadeus/scratch.ts'));
  try {
    const view = editor.create(host, {
      model, theme: 'amadeus', automaticLayout: true, ariaLabel: 'Черновик кода',
      wordWrap: 'on', lineNumbers: 'on', minimap: { enabled: false },
      padding: { top: 12 }, scrollBeyondLastLine: false, links: false,
      fontFamily: 'Consolas, monospace', fontSize: 14,
    });
    return new Documents(view, model);
  } catch (error) {
    model.dispose();
    throw error;
  }
}
