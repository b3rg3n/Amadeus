import { useEffect, useRef, useState } from 'react';
import { type DictationResult, type DictationSettings } from '../../shared/dictation';
import { hasSpeech } from './dictation-audio';

import { captureSpeech } from './continuous-dictation';
import { joinSpeech } from './text-drafts';

type Recording = { capture?: ReturnType<typeof captureSpeech>; onDiscard?: () => void };

export function useDictation(settings?: DictationSettings) {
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
      recording?.capture?.discard();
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
    recording.capture?.discard();
    recording.onDiscard?.();
    setPhase('transcribing');
    await window.amadeus.cancelDictation().catch(() => {});
    setPhase('idle');
  }

  async function process(recording: Recording, audio: ArrayBuffer, onTranscript: (result: DictationResult) => void, config?: DictationSettings) {
    if (active.current !== recording) return;
    if (config?.vad && !hasSpeech(audio, config.vadSensitivity)) {
      setError('VAD не обнаружил речь. Отключите проверку и повторите на той же записи.');
      return;
    }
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
    config?: DictationSettings, onRecording?: (audio: ArrayBuffer) => void, onDiscard?: () => void) {
    if (closing.current) return;
    const previous = active.current;
    if (previous) {
      if (owner === nextOwner) previous.capture?.stop();
      return;
    }
    if (phase !== 'idle') return;
    const recording = begin(nextOwner);
    setPhase('starting');
    let stream: MediaStream | undefined;
    try {
      const input = config ?? settings;
      stream = await navigator.mediaDevices.getUserMedia({ audio: {
        deviceId: input?.microphone ? { exact: input.microphone } : undefined,
        noiseSuppression: input?.noiseSuppression ?? true,
      } });
      if (active.current !== recording) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      recording.onDiscard = onDiscard;
      const test = nextOwner === 'test';
      let recognized = false;
      recording.capture = captureSpeech(stream, async audio => {
        if (active.current !== recording) return;
        onRecording?.(audio);
        if (test) {
          try {
            await process(recording, audio, onTranscript, config);
          } catch (error) {
            reportError(recording, error);
          }
          return;
        }
        if (input?.vad && !hasSpeech(audio, input.vadSensitivity)) return;
        const result = await window.amadeus.transcribeDictation(audio, config);
        if (active.current !== recording || !result.text) return;
        recognized = true;
        setStats(result.stats);
        onTranscript(result);
      }, (message, pending) => {
        if (active.current !== recording) return;
        setPhase('transcribing');
        void pending.then(() => {
          if (active.current === recording && !test && !recognized) setError('Речь не распознана. Попробуйте ещё раз.');
        }).catch(error => reportError(recording, error)).finally(() => {
          if (message && active.current === recording) setError(reason => `${message} ${reason}`.trim());
          finish(recording);
        });
      }, test);
      setPhase('recording');
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      if (active.current === recording) {
        active.current = undefined;
        setPhase('idle');
        setError('Микрофон недоступен. Проверьте подключение и разрешение системы на доступ к микрофону.');
      }
    }
  }

  async function retry(audio: ArrayBuffer[], apply: (text: string) => void) {
    if (closing.current || active.current || phase !== 'idle') return;
    const recording = begin('composer');
    setPhase('transcribing');
    try {
      let text = '';
      for (const chunk of audio) {
        if (settings?.vad && !hasSpeech(chunk, settings.vadSensitivity)) continue;
        const result = await window.amadeus.transcribeDictation(chunk);
        if (active.current !== recording) return;
        setStats(result.stats);
        text = joinSpeech(text, result.text);
      }
      if (text) apply(text);
      else setError('Речь не распознана. Проверьте настройки диктовки.');
    } catch (error) {
      reportError(recording, error);
    } finally {
      finish(recording);
    }
  }

  return { capture: active.current?.capture, available, phase, error, stats, owner, toggle, replay, retry, cancel };
}
