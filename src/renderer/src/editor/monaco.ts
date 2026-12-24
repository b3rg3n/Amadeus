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
import type { EditorDocument } from '../../../shared/editor';
import CoreWorker from 'monaco-editor/esm/vs/editor/editor.worker.js?worker';
import TypeScriptWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker.js?worker';
import { editor, Uri } from 'monaco-editor/esm/vs/editor/editor.api.js';

globalThis.MonacoEnvironment = {
  getWorker(_, label) {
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
    { token: 'keyword', foreground: 'ff899e' },
    { token: 'string', foreground: '94dda3' },
    { token: 'number', foreground: '85caff' },
    { token: 'comment', foreground: '9499a9', fontStyle: 'italic' },
  ],
});

export function openScratch(host: HTMLElement) {
  const model = editor.createModel('', 'typescript', Uri.parse('inmemory://amadeus/scratch.ts'));
  try {
    const view = editor.create(host, {
      model, theme: 'amadeus', automaticLayout: true, ariaLabel: 'Черновик кода',
      wordWrap: 'on', lineNumbers: 'on', minimap: { enabled: false },
      padding: { top: 12 }, scrollBeyondLastLine: false, links: false,
      fontFamily: 'Consolas, monospace', fontSize: 14,
    });
    let file: editor.ITextModel | null = null;
    let draftState: editor.ICodeEditorViewState | null = null;
    return {
      show(doc?: EditorDocument) {
        if (!file && !doc) return;
        if (!file) draftState = view.saveViewState();
        view.setModel(null);
        file?.dispose();
        file = doc ? editor.createModel(doc.text, undefined, Uri.from({ scheme: 'inmemory', authority: doc.projectId, path: '/' + doc.path })) : null;
        view.updateOptions({ readOnly: !!doc, ariaLabel: doc?.path ?? 'Черновик кода' });
        view.setModel(file ?? model);
        if (!doc) view.restoreViewState(draftState);
      },
      language(value: string) { editor.setModelLanguage(model, value); },
      wrap(enabled: boolean) { view.updateOptions({ wordWrap: enabled ? 'on' : 'off' }); },
      dispose() { view.dispose(); file?.dispose(); model.dispose(); },
    };
  } catch (error) {
    model.dispose();
    throw error;
  }
}
