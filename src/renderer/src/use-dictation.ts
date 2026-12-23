import { useEffect, useRef, useState } from 'react';
import { DICTATION_SECONDS, type DictationResult, type DictationSettings } from '../../shared/dictation';
import { recordingToWav } from './dictation-audio';

type Recording = { recorder?: MediaRecorder; timer?: number };

export function useDictation() {
  const [available, setAvailable] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'transcribing'>('idle');
  const [error, setError] = useState('');
  const [stats, setStats] = useState<DictationResult['stats']>();
  const [owner, setOwner] = useState<'composer' | 'test'>();
  const active = useRef<Recording | undefined>(undefined);
  const closing = useRef(false);

  useEffect(() => {
    void window.amadeus.dictationAvailable().then(setAvailable, () => setAvailable(false));
    function stopRecording() {
      const recording = active.current;
      active.current = undefined;
      window.clearTimeout(recording?.timer);
      recording?.recorder?.stream.getTracks().forEach((track) => track.stop());
    }
    const unsubscribe = window.amadeus.onDictationShutdown(() => {
      closing.current = true;
      stopRecording();
    });
    return () => {
      unsubscribe();
      stopRecording();
    };
  }, []);

  async function cancel() {
    const recording = active.current;
    if (!recording) return;
    active.current = undefined;
    window.clearTimeout(recording.timer);
    recording.recorder?.stream.getTracks().forEach((track) => track.stop());
    await window.amadeus.cancelDictation().catch(() => {});
    setPhase('idle');
  }

  async function process(recording: Recording, audio: ArrayBuffer, onTranscript: (result: DictationResult) => void, config?: DictationSettings) {
    if (active.current !== recording) return;
    const result = await window.amadeus.transcribeDictation(audio, config);
    if (active.current !== recording) return;
    setStats(result.stats);
    onTranscript(result);
    if (!result.text) setError('Речь не распознана. Попробуйте ещё раз.');
  }

  function finish(recording: Recording) {
    if (active.current === recording) {
      active.current = undefined;
      setPhase('idle');
    }
  }

  function reportError(recording: Recording, error: unknown) {
    if (active.current !== recording) return;
    const message = error instanceof Error ? error.message.split('Error: ').at(-1) : undefined;
    setError(message && /^[А-ЯЁ]/.test(message) ? message : 'Не удалось распознать запись. Проверьте настройки диктовки.');
  }

  function begin(nextOwner: 'composer' | 'test') {
    const recording: Recording = {};
    active.current = recording;
    setOwner(nextOwner);
    setStats(undefined);
    setError('');
    return recording;
  }

  async function replay(audio: ArrayBuffer, config: DictationSettings, onTranscript: (result: DictationResult) => void) {
    if (closing.current || active.current || phase !== 'idle') return;
    const recording = begin('test');
    setPhase('transcribing');
    try {
      await process(recording, audio, onTranscript, config);
    } catch (error) {
      reportError(recording, error);
    } finally {
      finish(recording);
    }
  }

  async function toggle(nextOwner: 'composer' | 'test', onTranscript: (result: DictationResult) => void,
    config?: DictationSettings, onRecording?: (audio: ArrayBuffer) => void) {
    if (closing.current) return;
    const previous = active.current;
    if (previous) {
      const recorder = previous.recorder;
      if (owner === nextOwner && recorder?.state === 'recording') recorder.stop();
      return;
    }
    if (phase !== 'idle') return;
    const recording = begin(nextOwner);
    setPhase('starting');
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (active.current !== recording) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
      recording.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        window.clearTimeout(recording.timer);
        recorder.stream.getTracks().forEach((track) => track.stop());
        if (active.current === recording) setError('Не удалось записать звук с микрофона.');
        finish(recording);
      };
      recorder.onstop = async () => {
        window.clearTimeout(recording.timer);
        recorder.stream.getTracks().forEach((track) => track.stop());
        if (active.current !== recording) return;
        setPhase('transcribing');
        try {
          const audio = await recordingToWav(new Blob(chunks, { type: recorder.mimeType }));
          if (active.current !== recording) return;
          onRecording?.(audio);
          await process(recording, audio, onTranscript, config);
        } catch (error) {
          reportError(recording, error);
        } finally {
          finish(recording);
        }
      };
      recorder.start();
      setPhase('recording');
      recording.timer = window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, DICTATION_SECONDS * 1000);
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      if (active.current === recording) {
        active.current = undefined;
        setPhase('idle');
        setError('Микрофон недоступен. Проверьте подключение и разрешения Windows.');
      }
    }
  }

  return { available, phase, error, stats, owner, toggle, replay, cancel };
}
