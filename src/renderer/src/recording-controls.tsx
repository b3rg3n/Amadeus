import { useEffect, useState } from 'react';
import type { captureSpeech } from './continuous-dictation';
import './recording-controls.css';

type Props = { capture: ReturnType<typeof captureSpeech>; cancel?: () => void };

export function RecordingControls({ capture, cancel }: Props) {
  const [{ seconds, level, paused }, update] = useState(capture.status);
  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => update(capture.status()), 80);
    return () => window.clearInterval(timer);
  }, [capture, paused]);

  const [playing, setPlaying] = useState(false);
  useEffect(() => capture.stopPreview, [capture]);
  const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
  return <div className="recording-controls">
    <span role="status">{paused ? 'На паузе' : 'Запись'}</span>
    <span role="timer">{minutes}:{String(seconds % 60).padStart(2, '0')}</span>
    <meter aria-label="Уровень микрофона" value={level} />
    {paused && <button type="button" onClick={() => {
      setPlaying(!playing);
      if (playing) capture.stopPreview();
      else capture.playPreview(() => setPlaying(false));
    }}>{playing ? 'Прервать прослушивание' : 'Прослушать'}</button>}
    <button type="button" onClick={() => {
      setPlaying(false);
      capture.togglePause();
      update(capture.status());
    }}>{paused ? 'Продолжить' : 'Пауза'}</button>
    {cancel && <button type="button" onClick={cancel} aria-label="Отменить запись">Отменить</button>}
  </div>;
}
