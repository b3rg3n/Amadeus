import { useState } from 'react';
import { VersionDiff } from './editor/version-diff';
import type { EditDecision, EditPreview } from '../../shared/edit-preview';

export function EditPreviewCard({ preview, onDecision }: { preview: EditPreview; onDecision: (decision: EditDecision['decision']) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const versions = preview.versions ?? (preview.create && preview.newText ? { before: '', after: preview.newText } : undefined);
  const text = <pre tabIndex={0} aria-label={preview.create ? 'Содержимое файла' : 'Удаляемый и добавляемый текст'}><code>
    {!preview.create && !preview.trash && <del>{preview.oldText.split(/\r\n|\n|\r/).map(line => `− ${line}`).join('\n')}</del>}
    {preview.create && !preview.newText && 'Пустой файл'}
    {preview.newText && <ins>{preview.newText.split(/\r\n|\n|\r/).map(line => `+ ${line}`).join('\n')}</ins>}
  </code></pre>;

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
    {preview.trash ? <>
      <h3>Переместить файл в корзину?</h3>
      <p><code>{preview.path}</code></p>
      <pre tabIndex={0}><code>{preview.oldText || 'Пустой файл'}</code></pre>
      <p>Подтверждение требуется даже при автоматическом одобрении правок.</p>
    </> : preview.destination ? <>
      <h3>Перемещение или переименование файла</h3>
      <pre tabIndex={0}><code><del>− {preview.path}</del>{'\n'}<ins>+ {preview.destination}</ins></code></pre>
      <p>«Применить» перенесёт файл, только если он не изменился и новый путь свободен.</p>
    </> : preview.directories ? <>
      <h3>{preview.directories.length === 1 ? 'Создание папки' : 'Создание папок'}</h3>
      <pre tabIndex={0} aria-label="Новые папки"><code><ins>{preview.directories.map(path => `+ ${path}/`).join('\n')}</ins></code></pre>
    </> : <>
    <h3>{preview.create ? 'Создание файла' : 'Предлагаемая правка'}</h3>
    <p><code>{preview.path}</code>{!preview.create && ` · строка ${preview.line}`}</p>
    {versions ? <VersionDiff path={preview.path} {...versions}>{text}</VersionDiff> : text}
    <p>{preview.create ? '«Применить» создаст файл, только если путь свободен.' : '«Применить» запишет правку, если файл не изменился после предпросмотра.'}</p>
    </>}
    {failed && <p role="alert">Не удалось отправить решение.</p>}
    <div className="appearance-actions">
      <button type="button" disabled={busy} onClick={() => void decide('reject')}>Отклонить</button>
      <button type="button" className="accent-button" disabled={busy} onClick={() => void decide('approve')}>{preview.trash ? 'В корзину' : 'Применить'}</button>
    </div>
  </section>;
}
