import { expect, it } from 'vitest';
import { DICTATION_SAMPLE_RATE as rate } from '../../shared/dictation';
import { encodeWav, hasSpeech } from './dictation-audio';

function wav(signal: (t: number) => number) {
  const samples = Float32Array.from({ length: rate }, (_, i) => signal(i / rate));
  return encodeWav({ length: samples.length, numberOfChannels: 1, getChannelData: () => samples });
}

it('повышение чувствительности позволяет распознать более тихую речь', () => {
  const pulse = (volume: number) => wav(t => t > 0.3 && t < 0.6 ? volume * Math.sin(2 * Math.PI * 250 * t) : 0);
  expect(hasSpeech(pulse(0.003), 'high')).toBe(true);
  expect(hasSpeech(pulse(0.003))).toBe(false);
  expect(hasSpeech(pulse(0.005))).toBe(true);
  expect(hasSpeech(pulse(0.005), 'low')).toBe(false);
  expect(hasSpeech(pulse(0), 'high')).toBe(false);
});

it('пропускает тишину, гул и короткий щелчок', () => {
  expect(hasSpeech(wav(() => 0))).toBe(false);
  expect(hasSpeech(wav(t => 0.04 * Math.sin(2 * Math.PI * 50 * t)))).toBe(false);
  expect(hasSpeech(wav(t => t < 0.025 ? Math.sin(2 * Math.PI * 800 * t) : 0))).toBe(false);
});

it('отличает всплеск голосовой частоты от ровного фона', () => {
  const background = (t: number) => 0.01 * Math.sin(2 * Math.PI * 250 * t);
  expect(hasSpeech(wav(background))).toBe(false);
  expect(hasSpeech(wav(t => background(t) * (t > 0.4 && t < 0.54 ? 4 : 1)))).toBe(true);
});
