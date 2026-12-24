import { Socket } from 'node:net';
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';

const applicationId = '1585591621230137416';

function endpoint(index: number) {
  const name = `discord-ipc-${index}`;
  return process.platform === 'win32' ? `\\\\?\\pipe\\${name}` : join(process.env.XDG_RUNTIME_DIR || tmpdir(), name);
}

function frame(op: number, payload: unknown) {
  const data = Buffer.from(JSON.stringify(payload));
  const header = Buffer.alloc(8);
  header.writeUInt32LE(op);
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data]);
}

export class DiscordRpc {
  private socket?: Socket;
  private retry?: NodeJS.Timeout;
  private delay = 1000;
  private started?: number;
  private ready = false;
  private nonce?: string;
  private ackTimer?: NodeJS.Timeout;
  private result?: string;

  get status() {
    if (this.started === undefined) return 'Для включения Discord сохраните настройки.';
    return this.result ?? (this.ready ? 'Ждём подтверждения Discord…' : 'Подключение к Discord…');
  }
  private runs = new Set<string>();

  constructor(private readonly createSocket = () => new Socket()) {}

  setEnabled(enabled: boolean) {
    if (enabled === (this.started !== undefined)) return;
    if (enabled) {
      this.started = Math.floor(Date.now() / 1000);
      this.connect(0);
      return;
    }
    clearTimeout(this.retry);
    clearTimeout(this.ackTimer);
    this.result = undefined;
    this.delay = 1000;
    this.started = undefined;
    const socket = this.socket;
    if (this.ready && socket && socket.writable) {
      this.publish(); // null activity, then flush before disconnecting
      socket.end(() => socket.destroy());
      setTimeout(() => socket.destroy(), 500).unref();
    } else socket?.destroy();
    this.socket = undefined;
    this.ready = false;
  }

  track(id: string, event: 'start' | 'cancelled' | 'error' | 'done') {
    const previous = this.runs.size;
    if (event === 'start') this.runs.add(id);
    else this.runs.delete(id);
    if (Boolean(previous) !== Boolean(this.runs.size)) this.publish();
  }

  interrupt() {
    if (!this.runs.size) return;
    this.runs.clear();
    this.publish();
  }

  private projectState?: string;

  setProject(folder: string | null | undefined) {
    const name = folder ? basename(folder).replace(/\s+/g, ' ').trim() : '';
    let state = 'Проект: ';
    for (const char of name) {
      if (Buffer.byteLength(state + char) > 128) break;
      state += char;
    }
    const next = name ? state : undefined;
    if (next === this.projectState) return;
    this.projectState = next;
    this.publish();
  }

  private publish() {
    if (!this.ready || !this.socket?.writable) return;
    const activity = this.started === undefined ? null : {
      details: this.runs.size ? 'Ожидает ответа ИИ' : 'В чате',
      state: this.projectState,
      assets: { large_image: 'kurisu1', large_text: 'Amadeus' },
      timestamps: { start: this.started },
    };
    clearTimeout(this.ackTimer);
    this.result = undefined;
    this.nonce = randomUUID();
    if (activity) {
      const socket = this.socket;
      this.ackTimer = setTimeout(() => {
        if (this.socket === socket) socket.destroy();
      }, 15000);
    }
    this.socket.write(frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: this.nonce }));
  }

  private connect(index: number) {
    if (this.started === undefined) return;
    const socket = this.socket = this.createSocket();
    let pending = Buffer.alloc(0);
    const timeout = setTimeout(() => socket.destroy(), 5000);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      clearTimeout(timeout);
      if (socket !== this.socket) return;
      this.socket = undefined;
      clearTimeout(this.ackTimer);
      if (this.ready || index === 9) this.result = 'Нет соединения. Проверьте настольный Discord. Повторяем подключение…';
      const connected = this.ready;
      this.ready = false;
      if (!connected && index < 9) return this.connect(index + 1);
      this.retry = setTimeout(() => this.connect(0), this.delay);
      this.delay = Math.min(60000, this.delay * 2);
    });
    socket.on('data', (chunk: Buffer) => {
      if (socket !== this.socket) return;
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 8) {
        const op = pending.readUInt32LE();
        const length = pending.readUInt32LE(4);
        if (length > 1024 * 1024 || op === 2) return socket.destroy();
        if (pending.length < 8 + length) return;
        const payload = pending.subarray(8, 8 + length);
        pending = pending.subarray(8 + length);
        if (op === 3) {
          const pong = Buffer.alloc(8);
          pong.writeUInt32LE(4);
          pong.writeUInt32LE(length, 4);
          socket.write(Buffer.concat([pong, payload]));
        } else if (op === 1) {
          try {
            const reply = JSON.parse(payload.toString());
            if (this.ready) {
              if (reply?.nonce !== this.nonce || reply.cmd !== 'SET_ACTIVITY') continue;
              clearTimeout(this.ackTimer);
              this.nonce = undefined;
              this.result = reply.evt === 'ERROR'
                ? `Discord отклонил активность (код ${Number.isInteger(reply.data?.code) ? reply.data.code : 'неизвестен'}).`
                : 'Discord принял активность. Видимость зависит от настроек конфиденциальности Discord.';
              continue;
            }
            if (reply?.evt !== 'READY') return socket.destroy();
          } catch { return socket.destroy(); }
          clearTimeout(timeout);
          this.ready = true;
          this.delay = 1000;
          this.publish();
        }
      }
    });
    try {
      socket.connect(endpoint(index), () => {
        if (this.socket === socket) socket.write(frame(0, { v: 1, client_id: applicationId }));
      });
    } catch { socket.destroy(); }
  }
}
