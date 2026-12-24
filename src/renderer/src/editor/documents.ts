import { editor, Uri, KeyMod, KeyCode } from 'monaco-editor/esm/vs/editor/editor.api.js';
import type { EditorDocument } from '../../../shared/editor';
import { codeSelection } from './code-selection';

type Tab = Omit<EditorDocument, 'text'> & {
  model: editor.ITextModel; saved: number; dirty: boolean;
  warning?: string; refreshing?: boolean;
};

export class Documents {
  readonly tabs: Tab[] = [];
  private states = new Map<editor.ITextModel, editor.ICodeEditorViewState | null>();
  active?: Tab;
  busy = false;
  error = '';
  changed = () => {};
  private pending = new Set<Tab>();
  private draining = false;
  private focus = () => this.schedule(this.tabs);
  private unsubscribe = window.amadeus.onDocumentsChanged((id, paths) => {
    const keys = paths.map(p => p.replaceAll('\\', '/').toLowerCase());
    this.schedule(this.tabs.filter(t => t.projectId === id && keys.includes(t.path.toLowerCase())));
  });
  private track() {
    void window.amadeus.trackDocuments(this.tabs.map(({ projectId, path, dirty }) => ({ projectId, path, dirty })))
      .catch(() => { this.error = 'Ошибка синхронизации с агентом'; this.changed(); });
  }
  private schedule(tabs: Tab[]) {
    for (const tab of tabs) this.pending.add(tab);
    void this.drain();
  }
  private async drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (!this.busy && this.pending.size) {
        const tab = this.pending.values().next().value!;
        this.pending.delete(tab);
        if (tab.model.isDisposed()) continue;
        const { path, projectId, version } = tab;
        const doc = await window.amadeus.openDocument({ path, projectId }).catch(() => undefined);
        if (tab.model.isDisposed() || version !== tab.version) continue;
        if (this.busy) { this.pending.add(tab); break; }
        const previous = tab.warning;
        if (!doc) tab.warning = 'Файл перемещён, удалён или недоступен. Текст оставлен в редакторе.';
        else if (doc.version === version) tab.warning = undefined;
        else if (tab.dirty) tab.warning = 'На диске другая версия. Ваши правки сохранены в буфере.';
        else {
          const state = this.active === tab ? this.view.saveViewState() : null;
          const { text, ...metadata } = doc;
          tab.refreshing = true;
          try {
            tab.model.setValue(text);
            Object.assign(tab, metadata, { saved: tab.model.getAlternativeVersionId(), warning: undefined });
            if (state) this.view.restoreViewState(state);
          } finally { tab.refreshing = false; }
          this.changed();
          continue;
        }
        if (tab.warning !== previous) this.changed();
      }
    } finally { this.draining = false; }
  }
  async copy(tab: Tab) {
    await this.operation(async () => {
      await window.amadeus.saveCopy((tab.bom ? '\ufeff' : '') + tab.model.getValue());
      return true;
    });
  }
  attach?: (file: ReturnType<typeof codeSelection>, projectId?: string) => void;
  selectionError = '';
  attachSelection() {
    try {
      const ranges = this.view.getSelections();
      const model = this.view.getModel();
      if (!model || !ranges?.length || ranges[0].isEmpty()) throw new Error('Сначала выделите код в редакторе.');
      if (ranges.length !== 1) throw new Error('Прикрепляйте по одному выделению.');
      if (!this.attach) throw new Error('Откройте сессию чата.');
      const file = codeSelection(model.getValueInRange(ranges[0]), ranges[0], model.getLanguageId(), this.active);
      this.attach(file, this.active?.projectId);
      this.selectionError = '';
    } catch (e) {
      this.selectionError = e instanceof Error ? e.message : 'Не удалось прикрепить код.';
    }
    this.changed();
  }
  constructor(private view: editor.IStandaloneCodeEditor, private draft: editor.ITextModel) {
    view.addAction({
      id: 'amadeus.attachSelection', label: 'Прикрепить выделение к чату',
      keybindings: [KeyMod.CtrlCmd | KeyCode.KeyL], keybindingContext: 'editorTextFocus',
      contextMenuGroupId: 'navigation', contextMenuOrder: 0,
      run: () => this.attachSelection(),
    });
    view.onDidChangeCursorSelection(() => {
      if (this.selectionError) { this.selectionError = ''; this.changed(); }
    });
    window.addEventListener('focus', this.focus);
    view.addCommand(KeyMod.CtrlCmd | KeyCode.KeyS, () => void this.save());
  }
  language(value: string) { editor.setModelLanguage(this.draft, value); }
  wrap(enabled: boolean) { this.view.updateOptions({ wordWrap: enabled ? 'on' : 'off' }); }
  open({ text, ...doc }: EditorDocument) {
    if (this.busy) return;
    let tab = this.tabs.find(t => t.projectId === doc.projectId && t.path === doc.path);
    if (!tab) {
      const model = editor.createModel(text, undefined, Uri.from({ scheme: 'inmemory', authority: doc.projectId, path: '/' + doc.path }));
      const file: Tab = { ...doc, model, saved: model.getAlternativeVersionId(), dirty: false };
      model.onDidChangeContent(() => {
        if (file.refreshing) return;
        const dirty = model.getAlternativeVersionId() !== file.saved;
        if (dirty !== file.dirty) { file.dirty = dirty; this.track(); this.changed(); if (!dirty && file.warning) this.schedule([file]); }
      });
      this.tabs.push(file);
      this.track();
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
    tab.warning = undefined;
    this.track();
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
    } finally { this.busy = false; this.changed(); void this.drain(); }
  }
  lockProject(locked: boolean) {
    this.view.updateOptions({ readOnly: locked });
    this.busy = locked;
    if (!locked) void this.drain();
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
    this.track();
    if (tab === this.active) this.select(this.tabs[i] ?? this.tabs[i - 1]);
    this.states.delete(tab.model);
    tab.model.dispose();
    this.changed();
  }
  reset() {
    this.select();
    for (const tab of this.tabs.splice(0)) tab.model.dispose();
    this.track();
    for (const key of this.states.keys()) if (key !== this.draft) this.states.delete(key);
    this.changed();
  }
  dispose() {
    window.removeEventListener('focus', this.focus);
    this.unsubscribe();
    this.pending.clear();
    void window.amadeus.trackDocuments([]);
    this.view.dispose();
    for (const tab of this.tabs) tab.model.dispose();
    this.draft.dispose();
  }
}
