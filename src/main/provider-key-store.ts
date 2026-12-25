import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apiKeySchema, type KeyStorage } from '../shared/connections';
import { PLUSVIBE_PROFILE, type PlusVibeConnection } from '../shared/plusvibe';

export type KeyEncryption = Pick<Electron.SafeStorage, 'isAsyncEncryptionAvailable' | 'encryptStringAsync' | 'decryptStringAsync'>;

export class ProviderKeyStore {
  private readonly filePath: string;
  private memoryKey?: string;
  private pending = Promise.resolve();

  constructor(private readonly directory: string, private readonly encryption: KeyEncryption, id: string, private readonly baseURL: string) {
    this.filePath = join(directory, `${id}-key.bin`);
  }

  loadStorage(): Promise<KeyStorage> {
    return this.enqueue(async () => (await this.read()).keyStorage);
  }

  loadKey(): Promise<string | undefined> {
    return this.enqueue(async () => (await this.read()).key);
  }

  save(input: unknown, restore?: { confirm: (replace: boolean) => Promise<boolean> }): Promise<KeyStorage> {
    return this.enqueue(async () => {
      const parsed = apiKeySchema.safeParse(input);
      if (!parsed.success) throw new Error('Некорректный API-ключ');

      let encrypted: Buffer | undefined;
      try {
        if (await this.encryption.isAsyncEncryptionAvailable()) {
          encrypted = await this.encryption.encryptStringAsync(`${this.baseURL}\n${parsed.data}`);
        }
      } catch {
        // A key that cannot be encrypted is allowed only in this process's memory.
      }

      if (restore) {
        if (!encrypted?.length) throw new Error('Шифрование недоступно');
        if (!await restore.confirm((await this.read()).keyStorage !== 'none')) return 'none';
      }
      if (!encrypted?.length) {
        await rm(this.filePath, { force: true });
        this.memoryKey = parsed.data;
        return 'memory';
      }

      await mkdir(this.directory, { recursive: true });
      const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporaryPath, encrypted, { flag: 'wx' });
        await rename(temporaryPath, this.filePath);
      } finally {
        await rm(temporaryPath, { force: true }).catch(() => {});
      }
      this.memoryKey = undefined;
      return 'encrypted';
    });
  }

  remove(): Promise<KeyStorage> {
    return this.enqueue<KeyStorage>(async () => {
      await rm(this.filePath, { force: true });
      this.memoryKey = undefined;
      return 'none';
    });
  }

  private async read(): Promise<{ keyStorage: KeyStorage; key?: string }> {
    if (this.memoryKey) return { keyStorage: 'memory', key: this.memoryKey };

    let encrypted: Buffer;
    try {
      encrypted = await readFile(this.filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { keyStorage: 'none' };
      throw error;
    }

    try {
      if (await this.encryption.isAsyncEncryptionAvailable()) {
        const { result } = await this.encryption.decryptStringAsync(encrypted);
        const prefix = `${this.baseURL}\n`;
        if (result.startsWith(prefix)) {
          const parsed = apiKeySchema.safeParse(result.slice(prefix.length));
          if (parsed.success) return { keyStorage: 'encrypted', key: parsed.data };
        }
      }
    } catch {
      // Keep the unreadable file so the user can replace or remove the key.
    }
    return { keyStorage: 'unavailable' };
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.then(() => {}, () => {});
    return result;
  }
}

export class PlusVibeKeyStore extends ProviderKeyStore {
  constructor(directory: string, encryption: KeyEncryption) {
    super(directory, encryption, PLUSVIBE_PROFILE.id, PLUSVIBE_PROFILE.baseURL);
  }

  async loadConnection(): Promise<PlusVibeConnection> { return this.connection(await this.loadStorage()); }
  async saveKey(input: unknown): Promise<PlusVibeConnection> {
    const key = apiKeySchema.safeParse(input);
    if (!key.success) throw new Error('Некорректный ключ PlusVibeAPI');
    return this.connection(await this.save(key.data));
  }
  async removeKey(): Promise<PlusVibeConnection> { return this.connection(await this.remove()); }

  private connection(keyStorage: KeyStorage): PlusVibeConnection {
    return { profile: { ...PLUSVIBE_PROFILE, hasKey: keyStorage === 'encrypted' || keyStorage === 'memory' }, keyStorage };
  }
}
