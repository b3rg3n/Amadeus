import { DICTATION_SECONDS, DICTATION_SAMPLE_RATE as rate } from '../../shared/dictation';
import { encodeWav } from './dictation-audio';

// Keep the microphone open across Whisper calls. Prefer a pause near the split.
export class SpeechBuffer {
  private samples = new Float32Array(rate * DICTATION_SECONDS);
  private used = 0;
  private quiet = 0;

  push(input: Float32Array) {
    let result: ArrayBuffer | undefined;
    for (const sample of input) {
      this.samples[this.used++] = sample;
      this.quiet = Math.abs(sample) < 0.009 ? this.quiet + 1 : 0;
      if (this.used === this.samples.length || (this.used >= this.samples.length * 0.75 && this.quiet >= rate * 0.35)) {
        result = this.flush();
      }
    }
    return result;
  }

  flush() {
    if (!this.used) return;
    const data = this.samples.subarray(0, this.used);
    this.used = this.quiet = 0;
    return encodeWav({ length: data.length, numberOfChannels: 1, getChannelData: () => data });
  }
}

export function captureSpeech(stream: MediaStream, transcribe: (wav: ArrayBuffer) => Promise<void>,
  stopped: (message: string, pending: Promise<void>) => void) {
  const context = new AudioContext({ sampleRate: rate });
  const buffer = new SpeechBuffer();
  let closed = false;
  let queued = 0;
  let pending = Promise.resolve();
  let failed = false;
  const started = performance.now();
  function enqueue(audio: ArrayBuffer) {
    queued++;
    pending = pending.then(() => transcribe(audio)).catch(() => {
      failed = true;
    }).finally(() => { queued--; });
  }
  function close(message = '', discard = false) {
    if (closed) return;
    closed = true;
    stream.getTracks().forEach(track => track.stop());
    void context.close().catch(() => {});
    if (discard) return;
    const last = buffer.flush();
    if (last) enqueue(last);
    stopped(message, pending.then(() => {
      if (failed) throw new Error('Не удалось распознать часть записи. Проверьте текст перед отправкой.');
    }));
  }
  function interrupted() {
    close(`Запись прервалась через ${Math.round((performance.now() - started) / 1000)} с. Проверьте подключение микрофона.`);
  }
  try {
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(1024, 1, 1);
    processor.onaudioprocess = event => {
      if (closed) return;
      const audio = buffer.push(event.inputBuffer.getChannelData(0));
      if (!audio) return;
      enqueue(audio);
      if (queued >= 4) close('Запись остановлена: Whisper не успевает обрабатывать звук.');
    };
    source.connect(processor);
    // The output buffer stays silent; connecting it keeps capture running.
    processor.connect(context.destination);
    stream.getAudioTracks().forEach(track => track.addEventListener('ended', interrupted, { once: true }));
    stream.addEventListener('inactive', interrupted, { once: true });
    void context.resume().catch(interrupted);
    return { stop: () => close(), discard: () => close('', true) };
  } catch (error) {
    close('', true);
    throw error;
  }
}
