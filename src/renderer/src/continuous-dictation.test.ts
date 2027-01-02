import { expect, it } from 'vitest';
import { SpeechBuffer } from './continuous-dictation';
import { DICTATION_SAMPLE_RATE as rate, WAV_HEADER_BYTES } from '../../shared/dictation';

it('делит шесть минут непрерывного звука без пропуска отсчётов на стыках', () => {
  const buffer = new SpeechBuffer();
  const parts: number[] = [];
  const input = new Float32Array(1024).fill(0.5);
  for (let i = 0; i < 360 * rate; i += input.length) {
    const wav = buffer.push(input);
    if (wav) parts.push(wav.byteLength);
  }
  expect(parts).toEqual(Array(6).fill(WAV_HEADER_BYTES + 60 * rate * 2));
  expect(buffer.flush()).toBeUndefined();
});

it('прослушивание на паузе включает прошлый фрагмент и не забирает хвост у Whisper', () => {
  const buffer = new SpeechBuffer();
  buffer.push(new Float32Array([0.1]));
  const first = buffer.flush();
  buffer.push(new Float32Array([0.2]));
  expect(buffer.preview()).toEqual([]);
  buffer.togglePause();
  const preview = buffer.preview();
  expect(preview[0]).toBe(first);
  expect(new Int16Array(preview[1], WAV_HEADER_BYTES)).toEqual(Int16Array.of(6553));
  buffer.push(new Float32Array([0.9]));
  buffer.togglePause();
  buffer.push(new Float32Array([0.3]));
  buffer.togglePause();
  expect(new Int16Array(buffer.flush()!, WAV_HEADER_BYTES)).toEqual(Int16Array.of(6553, 9830));
});

it('выбирает паузу и сохраняет хвост при ручной остановке', () => {
  const buffer = new SpeechBuffer();
  const silence = new Float32Array(1024);
  let part: ArrayBuffer | undefined;
  for (let i = 0; i < 45 * rate; i += silence.length) part = buffer.push(silence);
  expect(part?.byteLength).toBe(WAV_HEADER_BYTES + 45 * rate * 2);
  buffer.push(new Float32Array([1, -1]));
  const tail = new DataView(buffer.flush()!);
  expect(tail.getInt16(tail.byteLength - 4, true)).toBe(32767);
  expect(tail.getInt16(tail.byteLength - 2, true)).toBe(-32768);
  expect(buffer.flush()).toBeUndefined();
});

it('excludes paused samples from audio, timer and meter across splits', () => {
  const buffer = new SpeechBuffer();
  const voice = new Float32Array(rate).fill(0.25);
  buffer.push(voice);
  expect(buffer.status().level).toBeGreaterThan(0.5);
  buffer.togglePause();
  buffer.push(voice);
  expect(buffer.status()).toEqual({ seconds: 1, paused: true, level: 0 });
  buffer.togglePause();
  buffer.push(voice);
  expect(buffer.flush()?.byteLength).toBe(WAV_HEADER_BYTES + rate * 4);
  buffer.push(voice);
  expect(buffer.status().seconds).toBe(3);
});

it('keeps the test recording intact until the limit even with silence', () => {
  const buffer = new SpeechBuffer(true);
  const silence = new Float32Array(rate);
  for (let i = 0; i < 59; i++) expect(buffer.push(silence)).toBeUndefined();
  expect(buffer.push(new Float32Array(rate + 10))?.byteLength).toBe(WAV_HEADER_BYTES + rate * 120);
  expect(buffer.flush()).toBeUndefined();
});
