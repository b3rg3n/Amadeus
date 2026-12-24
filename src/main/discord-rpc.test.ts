import { Socket } from 'node:net';
import { expect, it, vi } from 'vitest';
import { DiscordRpc } from './discord-rpc';
import { settingsSchema } from '../shared/settings';

function fixture() {
  const frames: any[] = [];
  const sockets: Socket[] = [];
  const rpc = new DiscordRpc(() => {
    const socket = new Socket();
    sockets.push(socket);
    socket.connect = ((_path: string, connected: () => void) => {
      connected();
      return socket;
    }) as Socket['connect'];
    socket.write = (chunk: Buffer) => {
      frames.push(JSON.parse(chunk.subarray(8).toString()));
      return true;
    };
    return socket;
  });
  const ready = () => {
    const data = Buffer.from('{"evt":"READY"}');
    const header = Buffer.alloc(8);
    header.writeUInt32LE(1);
    header.writeUInt32LE(data.length, 4);
    sockets.at(-1)!.emit('data', header);
    sockets.at(-1)!.emit('data', data);
  };
  return { rpc, frames, sockets, ready };
}

it('publishes only changes between idle and busy, then clears activity', () => {
  const { rpc, frames, ready } = fixture();
  expect(settingsSchema.parse({}).discordRpcEnabled).toBe(false);
  rpc.setEnabled(true);
  ready();
  rpc.track('private1', 'start');
  rpc.track('private2', 'start');
  rpc.track('private1', 'cancelled');
  expect(frames).toHaveLength(3);
  rpc.track('private2', 'error');
  rpc.setEnabled(false);
  expect(frames[0].client_id).toBe('1585591621230137416');
  expect(frames[1].args.activity.assets.large_image).toBe('kurisu1');
  expect(frames.slice(1,4).map(f => f.args.activity.details)).toEqual(['В чате', 'Ожидает ответа ИИ', 'В чате']);
  expect(frames[4].args.activity).toBeNull();
  expect(JSON.stringify(frames)).not.toContain('private');
});

it('reports only acknowledgements for the latest activity and handles rejection', () => {
  const { rpc, frames, ready, sockets } = fixture();
  rpc.setEnabled(true);
  ready();
  function reply(index: number, evt: string | null) {
    const data = Buffer.from(JSON.stringify({ cmd: 'SET_ACTIVITY', nonce: frames[index].nonce, evt, data: { code: 4000 } }));
    const header = Buffer.alloc(8);
    header.writeUInt32LE(1);
    header.writeUInt32LE(data.length, 4);
    sockets[0].emit('data', Buffer.concat([header, data]));
  }
  reply(1, null);
  expect(rpc.status).toContain('принял');
  rpc.track('run', 'start');
  reply(1, null);
  expect(rpc.status).toContain('Ждём');
  reply(2, 'ERROR');
  expect(rpc.status).toContain('4000');
  rpc.setEnabled(false);
});

it('shows only the active folder name and clears it outside projects', () => {
  const { rpc, frames, ready } = fixture();
  rpc.setProject('/private/Amadeus');
  rpc.setEnabled(true);
  ready();
  expect(frames[1].args.activity.state).toBe('Проект: Amadeus');
  rpc.track('run', 'start');
  rpc.setProject('/private/Тест');
  expect(frames[3].args.activity).toMatchObject({ state: 'Проект: Тест', details: 'Ожидает ответа ИИ' });
  rpc.setProject('/private/Тест');
  expect(frames).toHaveLength(4);
  rpc.setProject('/private/' + 'Я'.repeat(150));
  expect(Buffer.byteLength(frames[4].args.activity.state)).toBeLessThanOrEqual(128);
  rpc.setProject(null);
  expect(frames[5].args.activity).not.toHaveProperty('state');
  expect(JSON.stringify(frames)).not.toContain('private');
  rpc.setEnabled(false);
});

it('reconnects and stops even during handshake', () => {
  vi.useFakeTimers();
  try {
    const { rpc, sockets, ready, frames } = fixture();
    rpc.setEnabled(true);
    ready();
    sockets[0].emit('close');
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    rpc.setEnabled(false);
    ready();
    sockets[1].emit('close');
    vi.advanceTimersByTime(65000);
    expect(frames).toHaveLength(3);
    expect(sockets[1].destroyed).toBe(true);
  } finally { vi.useRealTimers(); }
});
