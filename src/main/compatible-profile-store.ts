import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compatibleConfigSchema, saveCompatibleSchema, type CompatibleProfile } from '../shared/compatible-provider';
import { ProviderKeyStore, type KeyEncryption } from './provider-key-store';

export class CompatibleProfileStore {
  private readonly filePath: string;
  private keys?: ProviderKeyStore;
  private pending = Promise.resolve();

  constructor(private readonly directory: string, private readonly encryption: KeyEncryption) {
    this.filePath = join(directory, 'compatible-provider.json');
  }

  load(): Promise<CompatibleProfile | undefined> {
    return this.enqueue(async () => this.connection(await this.read()));
  }

  remove(id: string) {
    return this.enqueue(async () => {
      const config = await this.read();
      if (!config || config.id !== id) throw new Error('Profile changed');
      await this.keyStore(config).remove();
      await rm(this.filePath);
      this.keys = undefined;
    });
  }

  credentials(id: string) {
    return this.enqueue(async () => {
      const config = await this.read();
      if (!config || config.id !== id) throw new Error('Профиль API больше не доступен');
      const key = config.apiType !== 'lm-studio' && config.useKey ? await this.keyStore(config).loadKey() : null;
      return { baseURL: config.baseURL, key, ...(config.apiType && { apiType: config.apiType }) };
    });
  }

  save(input: unknown, restore?: Parameters<ProviderKeyStore['save']>[1], expectedId?: string): Promise<CompatibleProfile> {
    return this.enqueue(async () => {
      const parsed = saveCompatibleSchema.safeParse(input);
      if (!parsed.success) throw new Error('Некорректные настройки профиля API');
      const { key, ...fields } = parsed.data;
      if (fields.apiType === 'lm-studio') fields.useKey = false;
      const previous = await this.read();
      if (expectedId && previous?.id !== expectedId) throw new Error('Profile changed');
      const sameAddress = previous?.baseURL === fields.baseURL;
      const config = { ...fields, id: sameAddress ? previous.id : randomUUID() };
      const previousKeys = previous && this.keyStore(previous);
      const keys = sameAddress ? previousKeys! : new ProviderKeyStore(this.directory, this.encryption, config.id, config.baseURL);
      if (config.useKey && !key && (!sameAddress || !previous.useKey || !await keys.loadKey())) {
        throw new Error('Для этого адреса введите новый ключ');
      }

      await mkdir(this.directory, { recursive: true });
      const temporary = `${this.filePath}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
        if (config.useKey && key && await keys.save(key, restore) === 'none') throw new Error('Отменено');
        await rename(temporary, this.filePath);
      } catch (error) {
        if (!sameAddress) await keys.remove().catch(() => {});
        throw error;
      } finally {
        await rm(temporary, { force: true }).catch(() => {});
      }
      this.keys = keys;
      if (!sameAddress) await previousKeys?.remove().catch(() => {});
      if (!config.useKey) await keys.remove().catch(() => {});
      return (await this.connection(config))!;
    });
  }

  private async read() {
    try {
      return compatibleConfigSchema.parse(JSON.parse(await readFile(this.filePath, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  private keyStore(config: { id: string; baseURL: string }) {
    return this.keys ??= new ProviderKeyStore(this.directory, this.encryption, config.id, config.baseURL);
  }

  private async connection(config: Awaited<ReturnType<CompatibleProfileStore['read']>>): Promise<CompatibleProfile | undefined> {
    if (!config) return;
    const storage = config.apiType !== 'lm-studio' && config.useKey ? await this.keyStore(config).loadStorage() : 'none';
    return { ...config, kind: 'openai', hasKey: storage === 'encrypted' || storage === 'memory', temporaryKey: storage === 'memory' };
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.then(() => {}, () => {});
    return result;
  }
}
