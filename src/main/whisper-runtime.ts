import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { DictationGpu, WhisperModelId, WhisperRuntimeStatus } from '../shared/dictation';

export function whisperEnvironment() {
  const env: NodeJS.ProcessEnv = { ...process.env, AMADEUS_WHISPER_PARENT_PID: String(process.pid) };
  for (const key of Object.keys(env)) {
    if (/^(WHISPER_|GGML_|VK_)/i.test(key)) delete env[key];
  }
  return env;
}

const maxOutput = 256 * 1024;
const command = { initialize: 1, recognize: 2, cancel: 3, shutdown: 4 };
const reply = { ready: 11, transcript: 12 };

function frame(type: number, payload: Buffer = Buffer.alloc(0)) {
  const header = Buffer.alloc(5);
  header[0] = type;
  header.writeUInt32LE(payload.length, 1);
  return Buffer.concat([header, payload]);
}

type Message = { type: number; text: string };
type Worker = Pick<WhisperWorker, 'request' | 'stop'>;

export class WhisperWorker {
  private readonly child;
  private readonly closed;
  private buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  private receive?: { resolve: (message: Message) => void; reject: (error: Error) => void };
  private stopping?: Promise<void>;

  constructor(directory: string, onClose: () => void) {
    this.child = spawn(join(directory, process.platform === 'darwin' ? 'whisper-worker' : 'whisper-worker.exe'), [], {
      cwd: directory, env: whisperEnvironment(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    this.closed = new Promise<void>((resolve) => this.child.once('close', () => {
      this.fail();
      onClose();
      resolve();
    }));
    this.child.on('error', () => this.fail());
    this.child.stdin.on('error', () => this.fail());
    this.child.stdout.on('data', (chunk: Buffer) => this.read(chunk));
  }

  private fail() {
    this.receive?.reject(new Error('Постоянный процесс Whisper завершился или не ответил.'));
    this.receive = undefined;
  }

  private read(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length < 5) return;
    const size = this.buffer.readUInt32LE(1);
    if (size > maxOutput || this.buffer.length > 5 + size || !this.receive) {
      this.fail();
      void this.stop();
      return;
    }
    if (this.buffer.length < 5 + size) return;
    const message = { type: this.buffer[0], text: this.buffer.toString('utf8', 5) };
    this.buffer = Buffer.alloc(0);
    const receiver = this.receive;
    this.receive = undefined;
    receiver.resolve(message);
  }

  async request(type: number, data: Buffer, timeout: number, signal: AbortSignal) {
    signal.throwIfAborted();
    let cancelTimer: NodeJS.Timeout | undefined;
    const cancel = () => {
      if (type === command.recognize) this.child.stdin.write(frame(command.cancel));
      // Let the engine finish initialization or cooperatively abort inference
      // before terminating a worker that is stuck in native code.
      cancelTimer = setTimeout(() => void this.stop(), 5_000);
    };
    const timer = setTimeout(() => void this.stop(), timeout);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      return await new Promise<Message>((resolve, reject) => {
        if (this.stopping || this.receive) { reject(new Error('Постоянный процесс Whisper недоступен.')); return; }
        this.receive = { resolve, reject };
        this.child.stdin.write(frame(type, data));
      });
    } finally {
      clearTimeout(timer);
      clearTimeout(cancelTimer);
      signal.removeEventListener('abort', cancel);
    }
  }

  stop() {
    if (!this.stopping) {
      this.child.stdin.end(frame(command.shutdown));
      const force = setTimeout(() => this.child.kill(), 1_500);
      this.stopping = this.closed.finally(() => clearTimeout(force));
    }
    return this.stopping;
  }
}

type Entry = { worker: Worker; key: string; model: WhisperModelId; gpu?: DictationGpu; ready: boolean };

export class WhisperRuntime {
  private entry?: Entry;
  private status: WhisperRuntimeStatus = { phase: 'unloaded' };
  private disposing = false;
  private active = false;
  private unloading?: Promise<void>;

  constructor(private readonly directory: string, private readonly publish: (status: WhisperRuntimeStatus) => void,
    private readonly createWorker: (directory: string, onClose: () => void) => Worker = (directory, onClose) => new WhisperWorker(directory, onClose)) {}

  get model() { return this.entry?.model; }
  getStatus() { return this.status; }

  private update(phase: WhisperRuntimeStatus['phase'], model = this.entry?.model) {
    this.status = { phase, model };
    this.publish(this.status);
  }

  async transcribe(key: string, model: WhisperModelId, path: string, gpu: DictationGpu | undefined,
    options: string, audio: Buffer, signal: AbortSignal) {
    return this.withReady(key, model, path, gpu, signal, async (entry, timeout, loadMs, reused) => {
      this.update('recognizing');
      const message = await entry.worker.request(command.recognize, Buffer.concat([Buffer.from(options), audio]), timeout, signal);
      signal.throwIfAborted();
      const newline = message.text.indexOf('\n');
      const processingMs = Number(message.text.slice(0, newline));
      if (message.type !== reply.transcript || newline < 1 || !Number.isFinite(processingMs)) throw new Error('Постоянный процесс Whisper не смог обработать запись.');
      return { text: message.text.slice(newline + 1).trim(), loadMs, processingMs, reused, gpu: entry.gpu };
    });
  }

  preload(key: string, model: WhisperModelId, path: string, gpu: DictationGpu | undefined, signal: AbortSignal) {
    return this.withReady(key, model, path, gpu, signal, () => undefined);
  }

  private async withReady<T>(key: string, model: WhisperModelId, path: string, gpu: DictationGpu | undefined,
    signal: AbortSignal, run: (entry: Entry, timeout: number, loadMs: number, reused: boolean) => T | Promise<T>) {
    if (this.active || this.disposing || this.unloading) throw new Error('Постоянный процесс Whisper занят.');
    this.active = true;
    let entry: Entry | undefined;
    try {
      if (this.entry?.key !== key) await this.unload();
      signal.throwIfAborted();
      if (this.disposing) throw new Error('Приложение закрывается.');
      let loadMs = 0;
      const reused = Boolean(this.entry);
      if (!this.entry) {
        const worker = this.createWorker(join(this.directory, process.platform === 'darwin' ? 'mac' : gpu ? 'vulkan' : 'cpu'), () => {
          if (this.entry?.worker !== worker) return;
          this.entry = undefined;
          this.update('error', model);
        });
        this.entry = { worker, key, model, gpu, ready: false };
      }
      entry = this.entry;
      const timeout = entry.gpu ? 180_000 : 600_000;
      if (!entry.ready) {
        this.update('loading');
        const message = await entry.worker.request(command.initialize, Buffer.from(`${entry.gpu?.id ?? -1}\n${path}`), timeout, signal);
        loadMs = Number(message.text);
        if (message.type !== reply.ready || !Number.isFinite(loadMs)) throw new Error('Не удалось загрузить модель в постоянный процесс Whisper.');
        entry.ready = true;
      }
      signal.throwIfAborted();
      return await run(entry, timeout, loadMs, reused);
    } catch (error) {
      if (entry && this.entry === entry && (!signal.aborted || !entry.ready)) {
        await this.unload();
        if (!this.disposing && !signal.aborted) this.update('error', model);
      }
      throw error;
    } finally {
      this.active = false;
      if (entry && this.entry === entry && entry.ready) this.update('ready');
    }
  }

  async unload() {
    if (this.unloading) return this.unloading;
    const entry = this.entry;
    this.entry = undefined;
    if (entry) {
      this.update('unloading', entry.model);
      this.unloading = entry.worker.stop();
      try { await this.unloading; } finally { this.unloading = undefined; }
    }
    if (this.status.phase !== 'unloaded') this.update('unloaded');
  }

  dispose() {
    this.disposing = true;
    return this.unload();
  }
}
