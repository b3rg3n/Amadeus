import { useState } from 'react';
import type { EditDecision, EditPreview } from '../../shared/edit-preview';

export function EditPreviewCard({ preview, onDecision }: { preview: EditPreview; onDecision: (decision: EditDecision['decision']) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function decide(decision: EditDecision['decision']) {
    setBusy(true);
    setFailed(false);
    try {
      await onDecision(decision);
    } catch {
      setBusy(false);
      setFailed(true);
    }
  }

  return <section className="edit-preview" aria-label="Предпросмотр правки">
    <h3>Предлагаемая правка</h3>
    <p><code>{preview.path}</code> · строка {preview.line}</p>
    <pre tabIndex={0} aria-label="Удаляемый и добавляемый текст"><code>
      <del>{preview.oldText.split(/\r\n|\n|\r/).map((line) => `− ${line}`).join('\n')}</del>
      {preview.newText && <ins>{preview.newText.split(/\r\n|\n|\r/).map((line) => `+ ${line}`).join('\n')}</ins>}
    </code></pre>
    <p>«Применить» запишет правку, если файл не изменился после предпросмотра.</p>
    {failed && <p role="alert">Не удалось отправить решение.</p>}
    <div className="appearance-actions">
      <button type="button" disabled={busy} onClick={() => void decide('reject')}>Отклонить</button>
      <button type="button" className="accent-button" disabled={busy} onClick={() => void decide('approve')}>Применить</button>
    </div>
  </section>;
}
