import { memo, useId, useState } from 'react';
import type { Attachment } from '../../shared/attachment';
import { Dialog } from './dialog';

// Draft edits preserve attachment objects. Use their identity rather than their
// position so removing a neighbour never replaces an existing image element.
const attachmentKeys = new WeakMap<Attachment, number>();
let nextAttachmentKey = 0;

export function attachmentKey(file: Attachment) {
  let key = attachmentKeys.get(file);
  if (key === undefined) {
    key = nextAttachmentKey++;
    attachmentKeys.set(file, key);
  }
  return key;
}

export const AttachmentList = memo(function AttachmentList({ files, onRemove }: {
  files: Attachment[];
  onRemove?: (file: Attachment) => void;
}) {
  const [preview, setPreview] = useState<{ name: string; src: string }>();
  const id = useId();
  return <>
    <ul className="attachment-list" aria-label={onRemove ? 'Вложения черновика' : 'Вложения сообщения'}>
      {files.map((file) => {
        const src = file.type.startsWith('image/') ? `data:${file.type};base64,${file.content}` : undefined;
        return <li key={attachmentKey(file)}>
          {src && <button type="button" className="attachment-thumbnail" aria-label={`Открыть изображение ${file.name}`}
            onClick={() => setPreview({ name: file.name, src })}>
            <img src={src} alt="" loading={onRemove ? 'eager' : 'lazy'} decoding="async" />
          </button>}
          <span title={file.name}>{file.name}</span>
          {onRemove && <button type="button" aria-label={`Убрать ${file.name}`} onClick={() => onRemove(file)}>×</button>}
        </li>;
      })}
    </ul>
    <Dialog id={id} className="attachment-preview" labelledBy={`${id}-title`} open={Boolean(preview)} onCancel={() => setPreview(undefined)}>
      {preview && <>
      <div className="settings-header">
        <h2 id={`${id}-title`}>{preview.name}</h2>
        <button type="button" aria-label="Закрыть предпросмотр" onClick={() => setPreview(undefined)}>×</button>
      </div>
      <img src={preview.src} alt={preview.name} />
      </>}
    </Dialog>
  </>;
});
