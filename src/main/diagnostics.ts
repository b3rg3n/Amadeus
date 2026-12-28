import { app } from 'electron';
import type { UpdateState } from '../shared/amadeus';

export function diagnostics(ota: UpdateState | undefined, readChannel: () => string) {
  const metrics = app.getAppMetrics();
  const mib = (items: typeof metrics) => Math.round(items.reduce((n, p) => n + p.memory.workingSetSize, 0) / 1024);
  return [
    `Amadeus ${app.getVersion()} · ${process.platform} ${process.arch}`,
    `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}`,
    `OTA: ${ota ? [ota.channel ?? readChannel(), ota.phase, ota.reason].filter(Boolean).join(' / ') : 'disabled'}`,
    `Процессов: ${metrics.length} · Сумма рабочих наборов: ${mib(metrics)} МиБ`,
    `Из них процесс GPU (RAM): ${mib(metrics.filter(p => p.type === 'GPU'))} МиБ`,
    `Композитинг GPU: ${app.getGPUFeatureStatus().gpu_compositing ?? 'unknown'}`,
  ].join('\n');
}
