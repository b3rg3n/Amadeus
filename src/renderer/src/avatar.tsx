import { useEffect, useRef, useState } from 'react';
import type { AccountState } from '../../shared/account';

const size = 128;

function paint(canvas: HTMLCanvasElement, pixels: string) {
  const data = Uint8ClampedArray.from(atob(pixels), c => c.charCodeAt(0));
  canvas.getContext('2d')?.putImageData(new ImageData(data, size, size), 0, 0);
}

// Share a single image across the feed, without keeping an account-wide cache.
export function feedPhoto(pixels?: string | null) {
  if (!pixels || typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  paint(canvas, pixels);
  return canvas.toDataURL();
}
export function Avatar({ user }: { user?: Pick<NonNullable<AccountState['user']>, 'name' | 'pixels'> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pixels = user?.pixels;
  useEffect(() => {
    if (pixels && canvas.current) paint(canvas.current, pixels);
  }, [pixels]);
  return <span className="account-avatar" aria-hidden="true">
    {pixels ? <canvas width={size} height={size} ref={canvas} /> : user
      ? Array.from(user.name.trim())[0]?.toUpperCase()
      : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
        <circle cx="12" cy="8" r="4" /><path d="M4 21a8 7 0 0 1 16 0" />
      </svg>}
  </span>;
}

async function thumbnail(file: File) {
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const { width, height } = image;
    const side = Math.min(width, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size);
    const bytes = ctx.getImageData(0, 0, size, size).data;
    let binary = '';
    for (let i = 0; i < bytes.length; i += 4096) binary += String.fromCharCode(...bytes.subarray(i, i + 4096));
    return btoa(binary);
  } finally { image.close(); }
}

export function AvatarEditor({ user, save }: { user: NonNullable<AccountState['user']>; save: (pixels: string | null) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [processing, setProcessing] = useState(false);
  return <div className="avatar-editor">
    <Avatar user={user} />
    <div>
      <input hidden ref={picker} type="file" accept="image/png,image/jpeg,image/webp" onChange={async e => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = '';
        if (!file) return;
        if (file.size > 10 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
          setError('Выбери PNG, JPEG или WebP до 10 МБ.');
          return;
        }
        setError('');
        setProcessing(true);
        try { save(await thumbnail(file)); }
        catch { setError('Не удалось прочитать изображение.'); }
        finally { setProcessing(false); }
      }} />
      <button type="button" disabled={processing} onClick={() => picker.current?.click()}>Сменить аватар</button>
      {user.pixels && <button type="button" disabled={processing} onClick={() => { setError(''); save(null); }}>Удалить фото</button>}
      <p>Фото обрежется по центру и сразу сохранится в аккаунте.</p>
      {error && <p role="alert">{error}</p>}
    </div>
  </div>;
}
