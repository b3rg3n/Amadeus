import { DICTATION_SECONDS, DICTATION_SAMPLE_RATE as rate, WAV_HEADER_BYTES } from '../../shared/dictation';
import { encodeWav } from './dictation-audio';

// Keep the microphone open across Whisper calls. Prefer a pause near the split.
export class SpeechBuffer {
  private samples = new Float32Array(rate * DICTATION_SECONDS);
  private used = 0;
  private quiet = 0;

  private count = 0;
  private level = 0;
  private paused = false;

  status() {
    return { seconds: Math.floor(this.count / rate), level: this.level, paused: this.paused };
  }

  togglePause() {
    this.paused = !this.paused;
    this.level = 0;
    return this.paused;
  }

  constructor(private single = false) {}

  push(input: Float32Array) {
    if (this.paused) return;
    let power = 0;
    let result: ArrayBuffer | undefined;
    for (const sample of input) {
      power += sample * sample;
      this.count++;
      this.samples[this.used++] = sample;
      this.quiet = Math.abs(sample) < 0.009 ? this.quiet + 1 : 0;
      if (this.used === this.samples.length || (!this.single && this.used >= this.samples.length * 0.75 && this.quiet >= rate * 0.35)) {
        result = this.flush();
        if (this.single) break;
      }
    }
    // Map RMS from -60 dBFS to full scale, with a short decay.
    const db = 10 * Math.log10(power / Math.max(1, input.length));
    this.level = Math.max(this.level * 0.7, Math.min(1, 1 + db / 60));
    return result;
  }

  private completed: ArrayBuffer[] = [];

  private snapshot() {
    if (!this.used) return;
    const data = this.samples.subarray(0, this.used);
    return encodeWav({ length: data.length, numberOfChannels: 1, getChannelData: () => data });
  }

  preview() {
    if (!this.paused) return [];
    const tail = this.snapshot();
    return tail ? [...this.completed, tail] : [...this.completed];
  }

  flush() {
    const audio = this.snapshot();
    this.used = this.quiet = 0;
    if (audio) this.completed.push(audio);
    return audio;
  }
}

export function captureSpeech(stream: MediaStream, transcribe: (wav: ArrayBuffer) => Promise<void>,
  stopped: (message: string, pending: Promise<void>) => void, single = false) {
  const context = new AudioContext({ sampleRate: rate });
  const buffer = new SpeechBuffer(single);
  let closed = false;
  let queued = 0;
  let pending = Promise.resolve();
  let failed = false;
  function enqueue(audio: ArrayBuffer) {
    queued++;
    pending = pending.then(() => transcribe(audio)).catch(() => {
      failed = true;
    }).finally(() => { queued--; });
  }
  let playback: AudioBufferSourceNode | undefined;
  function stopPreview() {
    if (!playback) return;
    playback.onended = null;
    playback.stop();
    playback.disconnect();
    playback = undefined;
  }
  function playPreview(done: () => void) {
    stopPreview();
    const chunks = buffer.preview();
    let index = 0;
    function next() {
      const chunk = chunks[index++];
      if (closed || !chunk) return done();
      const samples = new Int16Array(chunk, WAV_HEADER_BYTES);
      const audio = context.createBuffer(1, samples.length, rate);
      const channel = audio.getChannelData(0);
      for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
      const source = context.createBufferSource();
      source.buffer = audio;
      source.connect(context.destination);
      source.onended = () => {
        source.disconnect();
        if (playback !== source) return;
        playback = undefined;
        next();
      };
      playback = source;
      source.start();
    }
    next();
  }
  function close(message = '', discard = false) {
    if (closed) return;
    closed = true;
    stopPreview();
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
    close(`Запись прервалась через ${buffer.status().seconds} с. Проверьте подключение микрофона.`);
  }
  try {
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(1024, 1, 1);
    processor.onaudioprocess = event => {
      if (closed) return;
      const audio = buffer.push(event.inputBuffer.getChannelData(0));
      if (!audio) return;
      enqueue(audio);
      if (single) close();
      else if (queued >= 4) close('Запись остановлена: Whisper не успевает обрабатывать звук.');
    };
    source.connect(processor);
    // The output buffer stays silent; connecting it keeps capture running.
    processor.connect(context.destination);
    stream.getAudioTracks().forEach(track => track.addEventListener('ended', interrupted, { once: true }));
    stream.addEventListener('inactive', interrupted, { once: true });
    void context.resume().catch(interrupted);
    return {
      stop: () => close(),
      discard: () => close('', true),
      status: () => buffer.status(),
      playPreview,
      stopPreview,
      togglePause() {
        if (closed) return;
        stopPreview();
        const paused = buffer.togglePause();
        stream.getAudioTracks().forEach(track => { track.enabled = !paused; });
      },
    };
  } catch (error) {
    close('', true);
    throw error;
  }
}
