import type { Settings } from './settings';
import type { PlusVibeConnection, PlusVibeModelsResult } from './plusvibe';
import type { ChatEvent, ChatRequest, RunIdentity } from './chat';

export const GET_VERSION_CHANNEL = 'amadeus:getVersion';
export const LOAD_SETTINGS_CHANNEL = 'amadeus:loadSettings';
export const SAVE_SETTINGS_CHANNEL = 'amadeus:saveSettings';
export const SUPPORTS_SYSTEM_BACKGROUND_CHANNEL = 'amadeus:supportsSystemBackground';
export const LOAD_PLUSVIBE_CONNECTION_CHANNEL = 'amadeus:loadPlusVibeConnection';
export const SAVE_PLUSVIBE_KEY_CHANNEL = 'amadeus:savePlusVibeKey';
export const REMOVE_PLUSVIBE_KEY_CHANNEL = 'amadeus:removePlusVibeKey';
export const LIST_PLUSVIBE_MODELS_CHANNEL = 'amadeus:listPlusVibeModels';
export const START_CHAT_CHANNEL = 'amadeus:startChat';
export const STOP_CHAT_CHANNEL = 'amadeus:stopChat';
export const CHAT_EVENT_CHANNEL = 'amadeus:chatEvent';
export const OPEN_MESSAGE_LINK_CHANNEL = 'amadeus:openMessageLink';

export interface AmadeusApi {
  getVersion(): Promise<string>;
  loadSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<Settings>;
  supportsSystemBackground(): Promise<boolean>;
  loadPlusVibeConnection(): Promise<PlusVibeConnection>;
  savePlusVibeKey(key: string): Promise<PlusVibeConnection>;
  removePlusVibeKey(): Promise<PlusVibeConnection>;
  listPlusVibeModels(): Promise<PlusVibeModelsResult>;
  startChat(request: ChatRequest): Promise<void>;
  stopChat(ids: RunIdentity): Promise<void>;
  onChatEvent(listener: (event: ChatEvent) => void): () => void;
  openMessageLink(url: string): Promise<void>;
}
