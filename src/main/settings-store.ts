import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { settingsSchema, type Settings } from '../shared/settings';

export class SettingsStore {
  private readonly filePath: string;
  private pending = Promise.resolve();

  constructor(private readonly directory: string) {
    this.filePath = join(directory, 'settings.json');
  }

  load(): Promise<Settings> {
    return this.enqueue(() => this.read());
  }

  save(input: unknown): Promise<Settings> {
    return this.enqueue(async () => {
      const settings = settingsSchema.safeParse(input);
      if (!settings.success) {
        throw new Error('Некорректные настройки');
      }

      // Сохраняем повреждённый файл, даже если запись пришла раньше первого чтения.
      await this.read();
      await mkdir(this.directory, { recursive: true });
      const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporaryPath, `${JSON.stringify(settings.data, null, 2)}\n`, 'utf8');
        await rename(temporaryPath, this.filePath);
      } catch (error) {
        await rm(temporaryPath, { force: true }).catch(() => {});
        throw error;
      }
      return settings.data;
    });
  }

  private enqueue(operation: () => Promise<Settings>): Promise<Settings> {
    const result = this.pending.then(operation);
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  private async read(): Promise<Settings> {
    let content: string;
    try {
      content = await readFile(this.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return settingsSchema.parse({});
      }
      throw error;
    }

    let data: unknown;
    try {
      data = JSON.parse(content);
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }

    const settings = settingsSchema.safeParse(data);
    if (settings.success) {
      return settings.data;
    }

    await rename(this.filePath, `${this.filePath}.corrupt-${randomUUID()}.bak`);
    return settingsSchema.parse({});
  }
}
