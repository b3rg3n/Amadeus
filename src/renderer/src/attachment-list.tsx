import { memo, useId, useLayoutEffect, useRef, useState } from 'react';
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

function ImageViewer({ id, name, src, close }: { id: string; name: string; src: string; close: () => void }) {
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(100);
  const previous = useRef(100);
  const step = (delta: number) => setZoom(value => Math.max(100, Math.min(800, value + delta)));
  useLayoutEffect(() => {
    const box = viewport.current!;
    const ratio = zoom / previous.current;
    box.scrollLeft = (box.scrollLeft + box.clientWidth / 2) * ratio - box.clientWidth / 2;
    box.scrollTop = (box.scrollTop + box.clientHeight / 2) * ratio - box.clientHeight / 2;
    previous.current = zoom;
  }, [zoom]);
  useLayoutEffect(() => {
    const box = viewport.current!;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      if (event.deltaY) step(event.deltaY < 0 ? 25 : -25);
    }
    box.addEventListener('wheel', wheel, { passive: false });
    return () => box.removeEventListener('wheel', wheel);
  }, []);
  return <>
    <div className="settings-header">
      <h2 id={`${id}-title`} title={name}>{name}</h2>
      <button type="button" aria-label="Уменьшить" disabled={zoom === 100} onClick={() => step(-25)}>−</button>
      <button type="button" title="Вписать в окно" onClick={() => setZoom(100)}>{zoom}%</button>
      <button type="button" aria-label="Увеличить" disabled={zoom === 800} onClick={() => step(25)}>+</button>
      <button type="button" aria-label="Закрыть предпросмотр" onClick={close}>×</button>
    </div>
    <div className="preview-viewport" ref={viewport} data-zoomed={zoom > 100 || undefined}
      onDoubleClick={() => setZoom(zoom === 100 ? 200 : 100)}
      onPointerDown={event => {
        if (zoom === 100 || event.button !== 0) return;
        const box = event.currentTarget;
        box.setPointerCapture(event.pointerId);
        drag.current = { x: box.scrollLeft + event.clientX, y: box.scrollTop + event.clientY };
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onPointerMove={event => {
        if (drag.current) event.currentTarget.scrollTo(drag.current.x - event.clientX, drag.current.y - event.clientY);
      }}>
      <img src={src} alt={name} draggable={false} style={{ width: `${zoom}%`, height: `${zoom}%` }} />
    </div>
  </>;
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
        const label = file.type === 'text' && file.localId
          ? `Локальный файл · ${formatBytes(file.size ?? 0)} · ${file.name}${onRemove ? '' : ' · для нового запроса выберите заново'}` : file.name;
        const src = file.type.startsWith('image/') ? `data:${file.type};base64,${file.content}` : undefined;
        return <li key={attachmentKey(file)}>
          {src && <button type="button" className="attachment-thumbnail" aria-label={`Открыть изображение ${file.name}`}
            onClick={() => setPreview({ name: file.name, src })}>
            <img src={src} alt="" loading={onRemove ? 'eager' : 'lazy'} decoding="async" />
          </button>}
          <span title={label}>{label}</span>
          {onRemove && <button type="button" aria-label={`Убрать ${file.name}`} onClick={() => onRemove(file)}>×</button>}
        </li>;
      })}
    </ul>
    <Dialog id={id} className="attachment-preview" labelledBy={`${id}-title`} open={Boolean(preview)} onCancel={() => setPreview(undefined)}>
      {preview && <ImageViewer {...preview} id={id} close={() => setPreview(undefined)} />}
    </Dialog>
  </>;
});
