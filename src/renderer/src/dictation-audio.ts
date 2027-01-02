import { DICTATION_SAMPLE_RATE, DICTATION_SECONDS, WAV_HEADER_BYTES } from '../../shared/dictation';

// Lightweight VAD for our mono PCM16 WAVs. Analyse 20 ms frames, but keep
// the entire original chunk (including quiet consonants) if speech is likely.
export function hasSpeech(audio: ArrayBuffer, sensitivity: 'low' | 'normal' | 'high' = 'normal') {
  const samples = new Int16Array(audio, WAV_HEADER_BYTES);
  const frame = DICTATION_SAMPLE_RATE / 50;
  const levels: number[] = [];
  for (let start = 0; start + frame <= samples.length; start += frame) {
    let power = 0;
    let crossings = 0;
    for (let i = start; i < start + frame; i++) {
      power += samples[i] ** 2;
      if (i > start && (samples[i] < 0) !== (samples[i - 1] < 0)) crossings++;
    }
    // Exclude low hum and high-frequency noise from voiced frames.
    levels.push(crossings >= 3 && crossings <= 110 ? Math.sqrt(power / frame) : 0);
  }
  const sorted = [...levels].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.15)] ?? 0;
  const threshold = sensitivity === 'high' ? Math.max(40, floor * 1.3)
    : sensitivity === 'low' ? Math.max(160, floor * 2.2) : Math.max(80, floor * 1.6);
  // At least four active frames in 120 ms; isolated clicks don't qualify.
  let active = 0;
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] >= threshold) active++;
    if (i >= 6 && levels[i - 6] >= threshold) active--;
    if (active >= 4) return true;
  }
  return false;
}

export function encodeWav(audio: Pick<AudioBuffer, 'length' | 'numberOfChannels' | 'getChannelData'>): ArrayBuffer {
  const length = Math.min(audio.length, DICTATION_SAMPLE_RATE * DICTATION_SECONDS);
  const result = new ArrayBuffer(WAV_HEADER_BYTES + length * 2);
  const wav = new DataView(result);
  wav.setUint32(0, 0x52494646); // RIFF
  wav.setUint32(4, result.byteLength - 8, true);
  wav.setUint32(8, 0x57415645); // WAVE
  wav.setUint32(12, 0x666d7420); // fmt
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, DICTATION_SAMPLE_RATE, true);
  wav.setUint32(28, DICTATION_SAMPLE_RATE * 2, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  wav.setUint32(36, 0x64617461); // data
  wav.setUint32(40, length * 2, true);

  const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
  for (let index = 0; index < length; index++) {
    let sum = 0;
    for (const channel of channels) sum += channel[index];
    const sample = Math.max(-1, Math.min(1, sum / channels.length));
    wav.setInt16(WAV_HEADER_BYTES + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return result;
}
