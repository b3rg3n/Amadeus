import { DICTATION_SAMPLE_RATE, DICTATION_SECONDS, WAV_HEADER_BYTES } from '../../shared/dictation';

export async function recordingToWav(recording: Blob): Promise<ArrayBuffer> {
  const context = new OfflineAudioContext(1, 1, DICTATION_SAMPLE_RATE);
  const audio = await context.decodeAudioData(await recording.arrayBuffer());
  return encodeWav(audio);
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
