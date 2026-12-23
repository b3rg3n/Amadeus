let electron = require("electron");
// src/shared/amadeus.ts
var GET_VERSION_CHANNEL = "amadeus:getVersion";
var LOAD_SETTINGS_CHANNEL = "amadeus:loadSettings";
var SAVE_SETTINGS_CHANNEL = "amadeus:saveSettings";
var SUPPORTS_SYSTEM_BACKGROUND_CHANNEL = "amadeus:supportsSystemBackground";
var LOAD_PLUSVIBE_CONNECTION_CHANNEL = "amadeus:loadPlusVibeConnection";
var SAVE_PLUSVIBE_KEY_CHANNEL = "amadeus:savePlusVibeKey";
var REMOVE_PLUSVIBE_KEY_CHANNEL = "amadeus:removePlusVibeKey";
var LIST_PLUSVIBE_MODELS_CHANNEL = "amadeus:listPlusVibeModels";
var LIST_PLUSVIBE_PRICING_CHANNEL = "amadeus:listPlusVibePricing";
var POLZA_PROFILE_CHANNEL = "amadeus:polzaProfile";
var LOAD_COMPATIBLE_PROFILE_CHANNEL = "amadeus:loadCompatibleProfile";
var SAVE_COMPATIBLE_PROFILE_CHANNEL = "amadeus:saveCompatibleProfile";
var LIST_COMPATIBLE_MODELS_CHANNEL = "amadeus:listCompatibleModels";
var SET_PLUSVIBE_BILLING_ACTIVE_CHANNEL = "amadeus:setPlusVibeBillingActive";
var REFRESH_PLUSVIBE_BILLING_CHANNEL = "amadeus:refreshPlusVibeBilling";
var PLUSVIBE_BILLING_CHANNEL = "amadeus:plusVibeBilling";
var LIST_PLUSVIBE_GENERATIONS_CHANNEL = "amadeus:listPlusVibeGenerations";
var START_CHAT_CHANNEL = "amadeus:startChat";
var PASTE_ATTACHMENTS_CHANNEL = "amadeus:pasteAttachments";
var DICTATION_AVAILABLE_CHANNEL = "amadeus:dictationAvailable";
var TRANSCRIBE_DICTATION_CHANNEL = "amadeus:transcribeDictation";
var CANCEL_DICTATION_CHANNEL = "amadeus:cancelDictation";
var DICTATION_HARDWARE_CHANNEL = "amadeus:dictationHardware";
var WHISPER_STATUS_CHANNEL = "amadeus:whisperStatus";
var GET_WHISPER_STATUS_CHANNEL = "amadeus:getWhisperStatus";
var UNLOAD_WHISPER_CHANNEL = "amadeus:unloadWhisper";
var DICTATION_SHUTDOWN_CHANNEL = "amadeus:dictationShutdown";
var LIST_WHISPER_MODELS_CHANNEL = "amadeus:listWhisperModels";
var DOWNLOAD_WHISPER_MODEL_CHANNEL = "amadeus:downloadWhisperModel";
var CANCEL_WHISPER_DOWNLOAD_CHANNEL = "amadeus:cancelWhisperDownload";
var DELETE_WHISPER_MODEL_CHANNEL = "amadeus:deleteWhisperModel";
var WHISPER_PROGRESS_CHANNEL = "amadeus:whisperProgress";
var COPY_TEXT_CHANNEL = "amadeus:copyText";
var STOP_CHAT_CHANNEL = "amadeus:stopChat";
var DECIDE_EDIT_CHANNEL = "amadeus:decideEdit";
var CHAT_EVENT_CHANNEL = "amadeus:chatEvent";
var OPEN_MESSAGE_LINK_CHANNEL = "amadeus:openMessageLink";
var LOAD_WORKSPACE_CHANNEL = "amadeus:loadWorkspace";
var OPEN_PROJECT_CHANNEL = "amadeus:openProject";
var SELECT_WORKSPACE_CHANNEL = "amadeus:selectWorkspace";
var CREATE_SESSION_CHANNEL = "amadeus:createSession";
var UPDATE_PREFERENCES_CHANNEL = "amadeus:updatePreferences";
var RENAME_SESSION_CHANNEL = "amadeus:renameSession";
var DELETE_SESSION_CHANNEL = "amadeus:deleteSession";
var SESSION_TITLE_CHANNEL = "amadeus:sessionTitle";
var HISTORY_ERROR_CHANNEL = "amadeus:historyError";
var NATIVE_DIALOG_CHANNEL = "amadeus:nativeDialog";
// src/preload/index.ts
electron.contextBridge.exposeInMainWorld("amadeus", {
	getVersion: () => electron.ipcRenderer.invoke(GET_VERSION_CHANNEL),
	loadSettings: () => electron.ipcRenderer.invoke(LOAD_SETTINGS_CHANNEL),
	saveSettings: (settings) => electron.ipcRenderer.invoke(SAVE_SETTINGS_CHANNEL, settings),
	supportsSystemBackground: () => electron.ipcRenderer.invoke(SUPPORTS_SYSTEM_BACKGROUND_CHANNEL),
	loadPlusVibeConnection: () => electron.ipcRenderer.invoke(LOAD_PLUSVIBE_CONNECTION_CHANNEL),
	savePlusVibeKey: (key) => electron.ipcRenderer.invoke(SAVE_PLUSVIBE_KEY_CHANNEL, key),
	removePlusVibeKey: () => electron.ipcRenderer.invoke(REMOVE_PLUSVIBE_KEY_CHANNEL),
	listPlusVibeModels: () => electron.ipcRenderer.invoke(LIST_PLUSVIBE_MODELS_CHANNEL),
	listPlusVibePricing: () => electron.ipcRenderer.invoke(LIST_PLUSVIBE_PRICING_CHANNEL),
	polzaProfile: (key) => electron.ipcRenderer.invoke(POLZA_PROFILE_CHANNEL, key),
	loadCompatibleProfile: () => electron.ipcRenderer.invoke(LOAD_COMPATIBLE_PROFILE_CHANNEL),
	saveCompatibleProfile: (profile) => electron.ipcRenderer.invoke(SAVE_COMPATIBLE_PROFILE_CHANNEL, profile),
	listCompatibleModels: (id) => electron.ipcRenderer.invoke(LIST_COMPATIBLE_MODELS_CHANNEL, id),
	setPlusVibeBillingActive: (active) => electron.ipcRenderer.invoke(SET_PLUSVIBE_BILLING_ACTIVE_CHANNEL, active),
	refreshPlusVibeBilling: () => electron.ipcRenderer.invoke(REFRESH_PLUSVIBE_BILLING_CHANNEL),
	listPlusVibeGenerations: (query) => electron.ipcRenderer.invoke(LIST_PLUSVIBE_GENERATIONS_CHANNEL, query),
	onPlusVibeBilling(listener) {
		const handler = (_event, billing) => listener(billing);
		electron.ipcRenderer.on(PLUSVIBE_BILLING_CHANNEL, handler);
		return () => {
			electron.ipcRenderer.removeListener(PLUSVIBE_BILLING_CHANNEL, handler);
		};
	},
	startChat: (request) => electron.ipcRenderer.invoke(START_CHAT_CHANNEL, request),
	pasteAttachments: () => electron.ipcRenderer.invoke(PASTE_ATTACHMENTS_CHANNEL),
	dictationAvailable: () => electron.ipcRenderer.invoke(DICTATION_AVAILABLE_CHANNEL),
	transcribeDictation: (audio, testSettings) => electron.ipcRenderer.invoke(TRANSCRIBE_DICTATION_CHANNEL, audio, testSettings),
	cancelDictation: () => electron.ipcRenderer.invoke(CANCEL_DICTATION_CHANNEL),
	dictationHardware: () => electron.ipcRenderer.invoke(DICTATION_HARDWARE_CHANNEL),
	getWhisperStatus: () => electron.ipcRenderer.invoke(GET_WHISPER_STATUS_CHANNEL),
	onWhisperStatus: (listener) => {
		const receive = (_event, status) => listener(status);
		electron.ipcRenderer.on(WHISPER_STATUS_CHANNEL, receive);
		return () => electron.ipcRenderer.removeListener(WHISPER_STATUS_CHANNEL, receive);
	},
	unloadWhisper: () => electron.ipcRenderer.invoke(UNLOAD_WHISPER_CHANNEL),
	onDictationShutdown: (listener) => {
		const receive = () => listener();
		electron.ipcRenderer.on(DICTATION_SHUTDOWN_CHANNEL, receive);
		return () => electron.ipcRenderer.removeListener(DICTATION_SHUTDOWN_CHANNEL, receive);
	},
	listWhisperModels: () => electron.ipcRenderer.invoke(LIST_WHISPER_MODELS_CHANNEL),
	downloadWhisperModel: (id) => electron.ipcRenderer.invoke(DOWNLOAD_WHISPER_MODEL_CHANNEL, id),
	cancelWhisperDownload: () => electron.ipcRenderer.invoke(CANCEL_WHISPER_DOWNLOAD_CHANNEL),
	deleteWhisperModel: (id) => electron.ipcRenderer.invoke(DELETE_WHISPER_MODEL_CHANNEL, id),
	onWhisperProgress: (listener) => {
		const receive = (_event, value) => listener(value);
		electron.ipcRenderer.on(WHISPER_PROGRESS_CHANNEL, receive);
		return () => electron.ipcRenderer.removeListener(WHISPER_PROGRESS_CHANNEL, receive);
	},
	copyText: (text) => electron.ipcRenderer.invoke(COPY_TEXT_CHANNEL, text),
	stopChat: (ids) => electron.ipcRenderer.invoke(STOP_CHAT_CHANNEL, ids),
	decideEdit: (input) => electron.ipcRenderer.invoke(DECIDE_EDIT_CHANNEL, input),
	openMessageLink: (url) => electron.ipcRenderer.invoke(OPEN_MESSAGE_LINK_CHANNEL, url),
	loadWorkspace: () => electron.ipcRenderer.invoke(LOAD_WORKSPACE_CHANNEL),
	openProject: () => electron.ipcRenderer.invoke(OPEN_PROJECT_CHANNEL),
	selectWorkspace: (selection) => electron.ipcRenderer.invoke(SELECT_WORKSPACE_CHANNEL, selection),
	createSession: (projectId) => electron.ipcRenderer.invoke(CREATE_SESSION_CHANNEL, projectId),
	updatePreferences: (input) => electron.ipcRenderer.invoke(UPDATE_PREFERENCES_CHANNEL, input),
	renameSession: (sessionId, title) => electron.ipcRenderer.invoke(RENAME_SESSION_CHANNEL, {
		sessionId,
		title
	}),
	deleteSession: (sessionId) => electron.ipcRenderer.invoke(DELETE_SESSION_CHANNEL, sessionId),
	onSessionTitle(listener) {
		const handler = (_event, id, title) => listener(id, title);
		electron.ipcRenderer.on(SESSION_TITLE_CHANNEL, handler);
		return () => {
			electron.ipcRenderer.removeListener(SESSION_TITLE_CHANNEL, handler);
		};
	},
	onHistoryError(listener) {
		const handler = () => listener();
		electron.ipcRenderer.on(HISTORY_ERROR_CHANNEL, handler);
		return () => {
			electron.ipcRenderer.removeListener(HISTORY_ERROR_CHANNEL, handler);
		};
	},
	onNativeDialog(listener) {
		const handler = (_event, open) => listener(open);
		electron.ipcRenderer.on(NATIVE_DIALOG_CHANNEL, handler);
		return () => electron.ipcRenderer.removeListener(NATIVE_DIALOG_CHANNEL, handler);
	},
	onChatEvent(listener) {
		const handler = (_event, payload) => listener(payload);
		electron.ipcRenderer.on(CHAT_EVENT_CHANNEL, handler);
		return () => {
			electron.ipcRenderer.removeListener(CHAT_EVENT_CHANNEL, handler);
		};
	}
});
