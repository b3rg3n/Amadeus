import type { Settings } from './settings';

export const GET_VERSION_CHANNEL = 'amadeus:getVersion';
export const LOAD_SETTINGS_CHANNEL = 'amadeus:loadSettings';
export const SAVE_SETTINGS_CHANNEL = 'amadeus:saveSettings';
export const SUPPORTS_SYSTEM_BACKGROUND_CHANNEL = 'amadeus:supportsSystemBackground';

export interface AmadeusApi {
  getVersion(): Promise<string>;
  loadSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<Settings>;
  supportsSystemBackground(): Promise<boolean>;
}
