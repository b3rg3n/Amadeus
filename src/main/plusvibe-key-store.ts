import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apiKeySchema, PLUSVIBE_PROFILE, type PlusVibeConnection } from '../shared/plusvibe';

type KeyEncryption = Pick<Electron.SafeStorage, 'isAsyncEncryptionAvailable' | 'encryptStringAsync' | 'decryptStringAsync'>;

export class PlusVibeKeyStore {
  private readonly filePath: string;
  private memoryKey?: string;
  private pending = Promise.resolve();

  constructor(private readonly directory: string, private readonly encryption: KeyEncryption) {
    this.filePath = join(directory, `${PLUSVIBE_PROFILE.id}-key.bin`);
  }

  loadConnection(): Promise<PlusVibeConnection> {
    return this.enqueue(async () => {
      return this.connection((await this.read()).keyStorage);
    });
  }

  loadKey(): Promise<string | undefined> {
    return this.enqueue(async () => (await this.read()).key);
  }

  saveKey(input: unknown): Promise<PlusVibeConnection> {
    return this.enqueue(async () => {
      const parsed = apiKeySchema.safeParse(input);
      if (!parsed.success) throw new Error('Некорректный ключ PlusVibeAPI');

      let encrypted: Buffer | undefined;
      try {
        if (await this.encryption.isAsyncEncryptionAvailable()) {
          encrypted = await this.encryption.encryptStringAsync(`${PLUSVIBE_PROFILE.baseURL}\n${parsed.data}`);
        }
      } catch {
        // A key that cannot be encrypted is allowed only in this process's memory.
      }

      if (!encrypted?.length) {
        await rm(this.filePath, { force: true });
        this.memoryKey = parsed.data;
        return this.connection('memory');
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
      return this.connection('encrypted');
    });
  }

  removeKey(): Promise<PlusVibeConnection> {
    return this.enqueue(async () => {
      await rm(this.filePath, { force: true });
      this.memoryKey = undefined;
      return this.connection('none');
    });
  }

  private async read(): Promise<{ keyStorage: PlusVibeConnection['keyStorage']; key?: string }> {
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
        const prefix = `${PLUSVIBE_PROFILE.baseURL}\n`;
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

  private connection(keyStorage: PlusVibeConnection['keyStorage']): PlusVibeConnection {
    return { profile: { ...PLUSVIBE_PROFILE, hasKey: keyStorage === 'encrypted' || keyStorage === 'memory' }, keyStorage };
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.then(() => {}, () => {});
    return result;
  }
}
