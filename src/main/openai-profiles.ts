import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { saveCompatibleSchema, type CompatibleProfile } from '../shared/compatible-provider';
import type { ConnectionChange } from '../shared/connections';
import type { KeyEncryption } from './provider-key-store';
import { CompatibleProfileStore } from './compatible-profile-store';

type Entry = { slot: string; profile: CompatibleProfile; store: CompatibleProfileStore };

export class OpenAIProfiles {
  private entries = new Map<string, Entry>();
  private pending = Promise.resolve();
  readonly directory: string;
  constructor(root: string, private encryption: KeyEncryption) {
    this.directory = join(root, 'openai-profiles');
  }

  async initialize(first: CompatibleProfileStore) {
    const add = async (slot: string, store: CompatibleProfileStore) => {
      // A damaged profile must not prevent starting the app or loading other profiles.
      const profile = await store.load().catch(() => {
        console.warn('Не удалось прочитать профиль API', slot);
        return undefined;
      });
      if (profile && profile.apiType !== 'lm-studio') this.entries.set(slot, { slot, profile, store });
    };
    await add('openai', first);
    const dirs = await readdir(this.directory, { withFileTypes: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    for (const dir of dirs) {
      if (dir.isDirectory() && z.uuid().safeParse(dir.name).success) {
        await add(`openai-${dir.name}`, new CompatibleProfileStore(join(this.directory, dir.name), this.encryption));
      }
    }
  }

  all() { return [...this.entries.values()]; }
  find(id: string) { return this.all().find(e => e.profile.id === id); }

  async list() {
    return Promise.all(this.all().map(async ({ slot, store }) => ({ slot, profile: await store.load() })));
  }

  change(input: ConnectionChange) {
    const result = this.pending.then(() => this.write(input));
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  private async write({ slot, previousId, name, key, baseURL, deleteProfile }: ConnectionChange) {
    const entry = this.entries.get(slot);
    const old = await entry?.store.load();
    if (slot === 'openai-new' ? previousId || key === null : !entry || old?.id !== previousId) {
      throw new Error('Профиль изменился');
    }
    if (deleteProfile) {
      if (!entry || key !== null) throw new Error('Недопустимое удаление');
      await entry.store.remove(entry.profile.id);
      this.entries.delete(slot);
      return { slot, profile: undefined };
    }
    const data = saveCompatibleSchema.parse({
      name: key === null ? old?.name : name, baseURL: key === null ? old?.baseURL : baseURL,
      apiType: 'openai', key: key || undefined, useKey: key !== null && Boolean(key || old?.useKey),
    });
    if (this.all().some(e => e !== entry && e.profile.baseURL === data.baseURL)) throw new Error('Адрес уже добавлен');
    const uuid = randomUUID();
    const store = entry?.store ?? new CompatibleProfileStore(join(this.directory, uuid), this.encryption);
    const profile = await store.save(data, undefined, previousId);
    if (!entry) slot = `openai-${uuid}`;
    this.entries.set(slot, { slot, profile, store });
    return { slot, profile };
  }
}
