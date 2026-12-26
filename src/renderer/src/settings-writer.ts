import type { Settings } from '../../shared/settings';

// A queued write of an entire stale snapshot would undo the preceding change.
export class SettingsWriter {
  private pending = false;
  private latest?: Settings;

  async save(base: Settings | undefined, next: Settings, write: (value: Settings) => Promise<Settings>) {
    if (this.pending || (this.latest && this.latest !== base)) {
      throw Error('Настройки изменились. Повтори сохранение.');
    }
    this.pending = true;
    try {
      const saved = await write(next);
      this.latest = saved;
      return saved;
    } finally {
      this.pending = false;
    }
  }
}
