import { editor, Uri, KeyMod, KeyCode } from 'monaco-editor/esm/vs/editor/editor.api.js';
import type { EditorDocument } from '../../../shared/editor';

type Tab = Omit<EditorDocument, 'text'> & {
  model: editor.ITextModel; saved: number; dirty: boolean;
};

export class Documents {
  readonly tabs: Tab[] = [];
  private states = new Map<editor.ITextModel, editor.ICodeEditorViewState | null>();
  active?: Tab;
  busy = false;
  error = '';
  changed = () => {};
  constructor(private view: editor.IStandaloneCodeEditor, private draft: editor.ITextModel) {
    view.addCommand(KeyMod.CtrlCmd | KeyCode.KeyS, () => void this.save());
  }
  language(value: string) { editor.setModelLanguage(this.draft, value); }
  wrap(enabled: boolean) { this.view.updateOptions({ wordWrap: enabled ? 'on' : 'off' }); }
  open({ text, ...doc }: EditorDocument) {
    if (this.busy) return;
    let tab = this.tabs.find(t => t.projectId === doc.projectId && t.path === doc.path);
    if (!tab) {
      const model = editor.createModel(text, undefined, Uri.from({ scheme: 'inmemory', authority: doc.projectId, path: '/' + doc.path }));
      const file = { ...doc, model, saved: model.getAlternativeVersionId(), dirty: false };
      model.onDidChangeContent(() => {
        const dirty = model.getAlternativeVersionId() !== file.saved;
        if (dirty !== file.dirty) { file.dirty = dirty; this.changed(); }
      });
      this.tabs.push(file);
      tab = file;
    }
    this.select(tab);
  }
  select(tab?: Tab) {
    if (this.busy) return;
    if (tab !== this.active) {
      this.states.set(this.active?.model ?? this.draft, this.view.saveViewState());
      this.active = tab;
      const model = tab?.model ?? this.draft;
      this.view.setModel(model);
      this.view.restoreViewState(this.states.get(model) ?? null);
      this.view.updateOptions({ ariaLabel: tab?.path ?? 'Черновик кода' });
      this.error = '';
      this.changed();
    }
    this.view.focus();
  }
  private async write(tab: Tab) {
    const normalize = tab.eol === 'mixed';
    if (normalize && await window.amadeus.editorPrompt(tab.path, true) !== 0) return false;
    const saved = tab.model.getAlternativeVersionId();
    const result = await window.amadeus.saveDocument({ projectId: tab.projectId, path: tab.path,
      expectedVersion: tab.version, text: tab.model.getValue(), normalize });
    Object.assign(tab, result, { saved, dirty: saved !== tab.model.getAlternativeVersionId() });
    return !tab.dirty;
  }
  private async operation(work: () => Promise<boolean>) {
    if (this.busy) return false;
    this.busy = true;
    this.error = '';
    this.changed();
    try { return await work(); }
    catch (e) {
      this.error = e instanceof Error ? e.message : 'Не удалось сохранить изменения';
      return false;
    } finally { this.busy = false; this.changed(); }
  }
  lockProject(locked: boolean) {
    this.view.updateOptions({ readOnly: locked });
    this.busy = locked;
    this.changed();
  }
  async save() {
    const tab = this.active;
    if (tab?.dirty) await this.operation(() => this.write(tab));
  }
  async confirmClose(tabs = this.tabs) {
    return this.operation(async () => {
      this.view.updateOptions({ readOnly: true });
      try {
        for (const tab of tabs) {
          if (!tab.dirty) continue;
          const answer = await window.amadeus.editorPrompt(tab.path, false);
          if (answer === 1) continue;
          if (answer !== 0 || !await this.write(tab)) return false;
        }
        return true;
      } finally { this.view.updateOptions({ readOnly: false }); }
    });
  }
  async close(tab: Tab) {
    if (!await this.confirmClose([tab])) return;
    const i = this.tabs.indexOf(tab);
    this.tabs.splice(i, 1);
    if (tab === this.active) this.select(this.tabs[i] ?? this.tabs[i - 1]);
    this.states.delete(tab.model);
    tab.model.dispose();
    this.changed();
  }
  reset() {
    this.select();
    for (const tab of this.tabs.splice(0)) tab.model.dispose();
    for (const key of this.states.keys()) if (key !== this.draft) this.states.delete(key);
    this.changed();
  }
  dispose() {
    this.view.dispose();
    for (const tab of this.tabs) tab.model.dispose();
    this.draft.dispose();
  }
}
