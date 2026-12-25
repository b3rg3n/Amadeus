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
