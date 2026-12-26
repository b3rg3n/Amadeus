import { useEffect, useRef, useState } from 'react';

async function encode(file: File) {
  if (file.size > 16 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw Error();
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    for (const max of [2048, 1600, 1280, 960]) {
      const factor = Math.min(1, max / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * factor));
      canvas.height = Math.max(1, Math.round(image.height * factor));
      canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', 0.82);
      if (!url.startsWith('data:image/jpeg;base64,')) throw Error();
      const jpeg = url.split(',')[1];
      if (jpeg.length <= 800000) return jpeg;
    }
    throw Error();
  } finally { image.close(); }
}

export function useWallpaper(owner?: string) {
  const [photo, setPhoto] = useState<{ owner: string; url: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  async function sync(file?: File | null) {
    if (!owner) return;
    const token = ++generation.current;
    setBusy(true);
    setError('');
    try {
      const jpeg = file ? await encode(file).catch(() => { throw Error('Выбери JPG, PNG или WebP до 16 МБ.'); }) : file;
      if (token !== generation.current) return;
      const result = await window.amadeus.account({ action: 'wallpaper', owner, jpeg });
      if (token !== generation.current) return;
      if (result.sync?.owner !== owner || result.wallpaper === undefined) throw Error(result.message || 'Не удалось синхронизировать фон.');
      setPhoto(result.wallpaper ? { owner, url: `data:image/jpeg;base64,${result.wallpaper}` } : undefined);
    } catch (e) {
      if (token === generation.current) setError(e instanceof Error ? e.message : 'Не удалось синхронизировать фон.');
    } finally { if (token === generation.current) setBusy(false); }
  }
  useEffect(() => {
    setPhoto(undefined);
    void sync();
    return () => { generation.current++; };
  }, [owner]);
  const url = photo && photo.owner === owner ? photo.url : undefined;
  const controls = <section className="pref-group">
    <h3>Фон переписки</h3>
    {!owner ? <p>Войди в аккаунт для синхронизации фона.</p> : <>
      <p>Фото сразу сохранится в аккаунте для всех чатов. JPG, PNG или WebP до 16 МБ.</p>
      {url && <img alt="Фон переписки" style={{ width: '100%', height: 120, objectFit: 'cover', borderRadius: 10 }} src={url} />}
      <input type="file" aria-label="Выбрать фон" disabled={busy} accept="image/jpeg,image/png,image/webp" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void sync(file);
      }} />
      <div className="appearance-actions">
        <button type="button" disabled={busy} onClick={() => void sync()}>Обновить из облака</button>
        {url && <button type="button" disabled={busy} onClick={() => void sync(null)}>Удалить фон</button>}
      </div>
      {busy && <p role="status">Синхронизация…</p>}
      {error && <p role="alert">{error}</p>}
    </>}
  </section>;
  return { controls, layer: url && <div aria-hidden="true" className="chat-wallpaper" style={{ backgroundImage: `linear-gradient(var(--wallpaper-shade), var(--wallpaper-shade)), url("${url}")` }} /> };
}
