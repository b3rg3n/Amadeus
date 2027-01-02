import { spawn } from 'node:child_process';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { DICTATION_SAMPLE_RATE, MAX_DICTATION_BYTES, WAV_HEADER_BYTES,
  type DictationGpu, type DictationHardware, type DictationResult, type DictationSettings, type WhisperModelId, type WhisperRuntimeStatus } from '../shared/dictation';
import type { WhisperModels } from './whisper-models';
import { WhisperRuntime, whisperEnvironment } from './whisper-runtime';

const automaticThreads = () => Math.max(1, Math.min(8, Math.ceil(availableParallelism() / 2)));

export function selectGpu(settings: DictationSettings, gpus: DictationGpu[]) {
  if (settings.device === 'cpu') return;
  if (settings.device === 'vulkan' && settings.gpu !== null) return gpus.find(({ id }) => id === settings.gpu);
  return [...gpus].sort((a, b) => b.memoryBytes - a.memoryBytes || a.id - b.id)[0];
}

// Старый пункт фильтра «Дима Торжок» включает и варианты титров Whisper.
// Без имени убираем только отдельные реплики, а не упоминания города или профессии.
const torzhok = String.raw`(?:(?:дим[аы]|дмитри[йя]|д\.)[\s,–—-]*торжок|dima\s*torzh?ok)`;
const editor = String.raw`редактор(?:ы)?\s+субтитров`;
const credits = [
  String.raw`(?:субтитры\s+(?:сделал|создал|подготовил)|${editor})[\s:–—-]+${torzhok}`,
  String.raw`(?:${editor}|корректор)[\s:–—-]+[а-яё]\.\s*[а-яё]{2,}`,
  torzhok,
  String.raw`(?<=^|[.!?…\n][ \t]*)(?:торжок|${editor})(?=[.!?…]|\s*$)`,
];

export function filterDictation(text: string, ignored: string) {
  const phrases = ignored.split('\n').map(line => line.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!phrases.length) return text;
  const patterns = phrases.map(phrase => phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/(?<=[\p{L}\p{N}])\s+(?=[\p{L}\p{N}])/gu, '[\\s,–—-]+'));
  if (phrases.some(phrase => phrase.toLowerCase() === 'дима торжок')) patterns.unshift(...credits);
  const match = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${patterns.join('|')})(?![\\p{L}\\p{M}\\p{N}_])[.,!?…:;]*[ \\t]*`, 'giu');
  const filtered = text.replace(match, '');
  if (filtered === text) return text;
  return /[\p{L}\p{N}\p{S}]/u.test(filtered) ? filtered.trim() : '';
}

export function formatSpeech(text: string) {
  return text
    .replace(/(?<![\p{L}\p{N}_])(новая\s+строка|новый\s+абзац|открыть\s+скобку|закрыть\s+скобку)(?![\p{L}\p{N}_])/giu,
      (_, phrase: string) => {
        switch (phrase.toLowerCase().split(/\s/)[0]) {
          case 'новая': return '\n';
          case 'новый': return '\n\n';
          case 'открыть': return '(';
          default: return ')';
        }
      })
    .replace(/,?[ \t]*(\n+)[.,:;]?[ \t]*/g, '$1')
    .replace(/\([.,:]?[ \t]*/g, '(')
    .replace(/,?[ \t]+\)/g, ')');
}

export function replaceDictation(text: string, rules: string) {
  const normalize = (phrase: string) => phrase.toLowerCase().replace(/\s+/gu, ' ');
  const dictionary = new Map<string, string>();
  for (const line of rules.split('\n')) {
    const separator = line.indexOf('=');
    if (separator < 1) continue;
    const phrase = normalize(line.slice(0, separator).trim());
    const replacement = line.slice(separator + 1).trim();
    if (phrase && replacement) dictionary.set(phrase, replacement);
  }
  if (!dictionary.size) return text;
  const patterns = [...dictionary.keys()].sort((a, b) => b.length - a.length)
    .map(phrase => phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll(' ', '\\s+'));
  const match = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${patterns.join('|')})(?![\\p{L}\\p{M}\\p{N}_])`, 'giu');
  return text.replace(match, phrase => dictionary.get(normalize(phrase)) ?? phrase);
}

function initialPrompt(settings: DictationSettings) {
  return [settings.prompt, settings.terms].map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');
}

export function whisperArguments(model: string, settings: DictationSettings, threads: number, gpu?: DictationGpu) {
  const prompt = initialPrompt(settings);
  return ['-m', model, '-f', '-', '-l', settings.language, '-t', String(settings.threads ?? threads),
    '-bs', String(settings.beamSize), '-nt', '-otxt', '-of', '-',
    ...(gpu ? ['-dev', String(gpu.id)] : ['-ng']), ...(prompt ? ['--prompt', prompt] : [])];
}

export async function withCpuFallback<T>(gpu: DictationGpu | undefined, requested: DictationSettings['device'], signal: AbortSignal,
  run: (gpu?: DictationGpu) => Promise<T>) {
  if (gpu) {
    try {
      return { result: await run(gpu), gpu, fallback: false };
    } catch {
      signal.throwIfAborted();
    }
  }
  return { result: await run(), gpu: undefined, fallback: Boolean(gpu) || requested === 'vulkan' };
}

export function dictationTimings(stderr: string, audioMs: number, totalMs: number, processMs: number) {
  const load = stderr.match(/^whisper_print_timings:\s+load time =\s+([\d.]+) ms/m);
  const loadMs = load ? Number(load[1]) : undefined;
  const stages = [...stderr.matchAll(/^whisper_print_timings:\s+(?:mel|sample|encode|decode|batchd|prompt) time =\s+([\d.]+) ms/gm)];
  const processingMs = stages.length ? stages.reduce((sum, stage) => sum + Number(stage[1]), 0) : Math.max(0, processMs - (loadMs ?? 0));
  return { audioMs, loadMs, processingMs, totalMs, rtf: processingMs / audioMs };
}

function runProcess(exe: string, cwd: string, args: string[], timeout: number, signal: AbortSignal, audio?: Buffer) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(exe, args, { cwd, env: whisperEnvironment(), windowsHide: true, signal });
    let failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); }, timeout);
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (value: string) => {
      stdout += value;
      if (stdout.length > 256 * 1024) { failed = true; child.kill(); }
    });
    child.stderr.setEncoding('utf8').on('data', (value: string) => {
      stderr = (stderr + value).slice(-256 * 1024);
    });
    child.stdin.on('error', () => {});
    child.on('error', () => { failed = true; });
    child.on('close', (code) => {
      clearTimeout(timer);
      // Never expose native stderr, arguments, or recognized text in errors/logs.
      if (signal.aborted) reject(signal.reason);
      else if (failed || code !== 0) reject(new Error('Whisper не смог обработать запись. Проверьте настройки или выберите модель меньшего размера.'));
      else resolve({ stdout, stderr });
    });
    child.stdin.end(audio);
  });
}

export function runtimeConfiguration(settings: DictationSettings) {
  return settings.enabled && settings.keepLoaded ? `${settings.model}:${settings.device}:${settings.gpu ?? ''}` : undefined;
}

export function requiresWhisperUnload(previous: DictationSettings, current: DictationSettings) {
  return previous.model !== current.model || previous.device !== current.device || previous.gpu !== current.gpu
    || (previous.keepLoaded && !current.keepLoaded) || (previous.enabled && !current.enabled);
}

export class Dictation {
  private controller?: AbortController;
  private pending?: Promise<DictationResult>;
  private startup?: { controller: AbortController; model: WhisperModelId; task: Promise<void> };

  preloadOnStartup(settings: DictationSettings) {
    const key = runtimeConfiguration(settings);
    if (!settings.preloadOnStartup || !key || this.startup || this.pending || this.maintenance || this.lifetime.signal.aborted) return;
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      if (!await this.available()) return;
      const gpu = settings.device === 'cpu' ? undefined : selectGpu(settings, (await this.hardware()).gpus);
      signal.throwIfAborted();
      await this.models.withModel(settings.model, signal, path => withCpuFallback(gpu, settings.device, signal,
        device => this.runtime.preload(key, settings.model, path, device, signal)));
    };
    const task = load().catch(error => {
      if (!signal.aborted) console.warn('Не удалось заранее загрузить Whisper:', error);
    }).finally(() => { this.startup = undefined; });
    this.startup = { controller, model: settings.model, task };
  }
  private hardwareProbe?: Promise<DictationHardware>;
  private readonly lifetime = new AbortController();
  private readonly runtime: WhisperRuntime;
  private maintenance?: Promise<void>;
  private activeModel?: WhisperModelId;

  constructor(private readonly directory: string, private readonly models: WhisperModels, publish: (status: WhisperRuntimeStatus) => void) {
    this.runtime = new WhisperRuntime(directory, publish);
  }

  getStatus() { return this.runtime.getStatus(); }

  async available() {
    if (process.platform === 'darwin') {
      return (await stat(join(this.directory, 'mac', 'whisper-worker')).catch(() => undefined))?.isFile() ?? false;
    }
    if (process.platform !== 'win32' || process.arch !== 'x64') return false;
    return (await stat(join(this.directory, 'cpu', 'whisper-cli.exe')).catch(() => undefined))?.isFile() ?? false;
  }

  hardware(): Promise<DictationHardware> {
    return this.hardwareProbe ??= this.probe();
  }

  private async probe(): Promise<DictationHardware> {
    const threads = automaticThreads();
    const gpus: DictationGpu[] = [];
    if (process.platform === 'darwin') {
      if (process.arch === 'arm64' && await this.available()) {
        gpus.push({ id: 0, name: 'Apple Silicon', memoryBytes: totalmem() });
      }
      return { mac: true, gpus, threads };
    }
    if (await this.available() && !this.lifetime.signal.aborted) {
      const directory = join(this.directory, 'vulkan');
      const result = await runProcess(join(directory, 'whisper-devices.exe'), directory, [], 8_000, this.lifetime.signal).catch(() => undefined);
      for (const match of result?.stdout.matchAll(/^(\d+)\t(\d+)\t([^\r\n]+)\r?$/gm) ?? []) {
        gpus.push({ id: Number(match[1]), memoryBytes: Number(match[2]), name: match[3].trim() });
      }
    }
    return { gpus, threads };
  }

  async cancel() {
    this.controller?.abort();
    await this.pending?.catch(() => {});
  }

  configure(previous: DictationSettings, current: DictationSettings) {
    if (requiresWhisperUnload(previous, current)) return this.unload();
  }

  unload() {
    return this.maintain();
  }

  async removeModel(id: WhisperModelId) {
    await this.maintain(id);
  }

  private maintain(remove?: WhisperModelId): Promise<void> {
    const work = async () => {
      if (!remove || this.activeModel === remove || this.runtime.model === remove || this.startup?.model === remove) {
        this.startup?.controller.abort();
        this.controller?.abort();
        await Promise.all([this.startup?.task, this.runtime.unload(), this.pending?.catch(() => {})]);
      }
      if (remove) await this.models.remove(remove);
    };
    const task = this.maintenance ? this.maintenance.catch(() => {}).then(work) : work();
    this.maintenance = task;
    return task.finally(() => { if (this.maintenance === task) this.maintenance = undefined; });
  }

  async dispose() {
    this.lifetime.abort();
    this.startup?.controller.abort();
    this.controller?.abort();
    await Promise.all([this.startup?.task, this.runtime.dispose(), this.pending?.catch(() => {}), this.maintenance?.catch(() => {}), this.hardwareProbe]);
  }

  async transcribe(input: unknown, settings: DictationSettings): Promise<DictationResult> {
    if (this.lifetime.signal.aborted) throw new Error('Приложение закрывается.');
    if (this.pending || this.maintenance) throw new Error('Диктовка уже обрабатывается или выгружает модель.');
    if (!settings.enabled) throw new Error('Диктовка выключена в настройках.');
    if (!(input instanceof ArrayBuffer) || input.byteLength <= WAV_HEADER_BYTES || input.byteLength > MAX_DICTATION_BYTES) {
      throw new Error('Некорректная запись для диктовки.');
    }
    const audio = Buffer.from(input);
    if (audio.toString('ascii', 0, 4) !== 'RIFF' || audio.readUInt32LE(4) !== audio.length - 8
      || audio.toString('ascii', 8, 16) !== 'WAVEfmt ' || audio.readUInt32LE(16) !== 16
      || audio.readUInt16LE(20) !== 1 || audio.readUInt16LE(22) !== 1 || audio.readUInt32LE(24) !== DICTATION_SAMPLE_RATE
      || audio.readUInt32LE(28) !== DICTATION_SAMPLE_RATE * 2 || audio.readUInt16LE(32) !== 2 || audio.readUInt16LE(34) !== 16
      || audio.toString('ascii', 36, 40) !== 'data' || audio.length % 2 || audio.readUInt32LE(40) !== audio.length - WAV_HEADER_BYTES) {
      throw new Error('Некорректный формат записи.');
    }

    const controller = new AbortController();
    this.controller = controller;
    this.activeModel = settings.model;
    this.pending = this.run(audio, settings, controller.signal);
    try {
      const result = await this.pending;
      const filtered = filterDictation(result.text, settings.ignoredPhrases);
      const text = replaceDictation(filtered, settings.replacements);
      return { ...result, text: settings.voiceFormatting ? formatSpeech(text) : text };
    } finally {
      this.pending = undefined;
      this.controller = undefined;
      this.activeModel = undefined;
    }
  }

  private async run(audio: Buffer, settings: DictationSettings, signal: AbortSignal): Promise<DictationResult> {
    const started = performance.now();
    if (this.startup) await this.startup.task;
    signal.throwIfAborted();
    if (!await this.available()) throw new Error('Движок Whisper не установлен.');
    const { gpus, threads } = settings.device === 'cpu'
      ? { gpus: [], threads: automaticThreads() }
      : await this.hardware();
    const gpu = selectGpu(settings, gpus);
    signal.throwIfAborted();
    const key = runtimeConfiguration(settings);
    if (!key) await this.runtime.unload();
    let singleUseFallback = false;
    const audioMs = (audio.length - WAV_HEADER_BYTES) * 1000 / (DICTATION_SAMPLE_RATE * 2);
    return this.models.withModel(settings.model, signal, async (model) => {
      const stats = { model: settings.model, requested: settings.device, requestedGpu: gpu?.name };
      const mac = process.platform === 'darwin';
      if (key || mac) {
        const workerKey = key ?? 'single';
        const options = `${settings.language} ${settings.threads ?? threads} ${settings.beamSize}\n${initialPrompt(settings)}\n`;
        try {
          const result = await this.runtime.transcribe(workerKey, settings.model, model, gpu, options, audio, signal);
          return { text: result.text, stats: { ...stats, backend: result.gpu ? (mac ? 'metal' : 'vulkan') : 'cpu', deviceName: result.gpu?.name,
            fallback: !result.gpu && (Boolean(gpu) || settings.device === 'vulkan'), reused: result.reused, audioMs,
            loadMs: result.loadMs, processingMs: result.processingMs, totalMs: performance.now() - started, rtf: result.processingMs / audioMs } };
        } catch (error) {
          signal.throwIfAborted();
          if (gpu) {
            try {
              const result = await this.runtime.transcribe(workerKey, settings.model, model, undefined, options, audio, signal);
              return { text: result.text, stats: { ...stats, backend: 'cpu', fallback: true, reused: result.reused, audioMs,
                loadMs: result.loadMs, processingMs: result.processingMs, totalMs: performance.now() - started, rtf: result.processingMs / audioMs } };
            } catch (cpuError) { signal.throwIfAborted(); if (mac) throw cpuError; }
          }
          if (mac) throw error;
          singleUseFallback = true;
        } finally {
          if (!key) await this.runtime.unload();
        }
      }
      const temp = await mkdtemp(join(tmpdir(), 'amadeus-dictation-'));
      try {
        const { result, gpu: used, fallback } = await withCpuFallback(gpu, settings.device, signal, async (device) => {
          const directory = join(this.directory, device ? 'vulkan' : 'cpu');
          const argumentsFile = join(temp, 'arguments.txt');
          // The response file preserves UTF-8 context on Windows. Audio and text stay in pipes.
          await writeFile(argumentsFile, whisperArguments(model, settings, threads, device).join('\n'), { signal });
          const launch = performance.now();
          const { stdout, stderr } = await runProcess(join(directory, 'whisper-cli.exe'), temp, ['@arguments.txt'], device ? 180_000 : 600_000, signal, audio);
          if (device && !/^whisper_backend_init_gpu: using Vulkan\d+ backend\s*$/mi.test(stderr)) {
            throw new Error('Vulkan не инициализирован.');
          }
          if (device && /failed to initialize|no GPU found/i.test(stderr)) throw new Error('Vulkan не инициализирован.');
          return { text: stdout.trim(), stderr, elapsed: performance.now() - launch };
        });
        return { text: result.text, stats: { ...stats,
          backend: used ? 'vulkan' : 'cpu', deviceName: used?.name, fallback, singleUseFallback,
          ...dictationTimings(result.stderr, audioMs, performance.now() - started, result.elapsed) } };
      } finally {
        await rm(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      }
    });
  }
}
