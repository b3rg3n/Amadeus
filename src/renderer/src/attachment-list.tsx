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

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export const AttachmentList = memo(function AttachmentList({ files, onRemove, onDownload }: {
  files: Attachment[];
  onRemove?: (file: Attachment) => void;
  onDownload?: (mediaId: string) => Promise<string | undefined>;
}) {
  const [preview, setPreview] = useState<{ name: string; src: string }>();
  const [busyId, setBusyId] = useState<string>();
  const [downloadError, setDownloadError] = useState<Record<string, string>>({});
  const id = useId();
  return <>
    <ul className="attachment-list" aria-label={onRemove ? 'Вложения черновика' : 'Вложения сообщения'}>
      {files.map((file) => {
        if (file.type === 'cloud') {
          const loading = busyId === file.mediaId;
          const err = downloadError[file.mediaId];
          return <li key={file.mediaId}>
            <span title={`${file.name} (${formatBytes(file.size)})`}>{file.name} · {formatBytes(file.size)}</span>
            {onDownload && <button type="button" disabled={!!busyId} onClick={async () => {
              setBusyId(file.mediaId);
              setDownloadError(prev => { const next = { ...prev }; delete next[file.mediaId]; return next; });
              try {
                const message = await onDownload(file.mediaId);
                if (message) setDownloadError(prev => ({ ...prev, [file.mediaId]: message }));
              } finally {
                setBusyId(undefined);
              }
            }}>{loading ? 'Загрузка…' : err ? 'Повторить' : 'Скачать'}</button>}
            {err && <span role="alert">{err}</span>}
          </li>;
        }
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
