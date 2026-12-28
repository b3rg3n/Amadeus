import { app, BrowserWindow, nativeTheme, screen } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getWindowMaterial, type Settings } from '../shared/settings';
import { getMacVibrancy, supportsMacVibrancy, supportsSystemBackground } from './window-background';

const SOLID_BACKGROUND = '#0a0b0d';

export function createMainWindow(initialSettings: Settings) {
  const devServerUrl = !app.isPackaged && process.env.ELECTRON_RENDERER_URL;
  const rendererUrl = new URL(
    devServerUrl || pathToFileURL(join(__dirname, '../renderer/index.html')),
  ).href;
  const systemBackgroundAvailable = supportsSystemBackground(process.platform, process.getSystemVersion());
  const macVibrancyAvailable = supportsMacVibrancy(process.platform);
  let activeMaterial = getWindowMaterial(initialSettings, systemBackgroundAvailable);
  let activeMacVibrancy = getMacVibrancy(initialSettings.interfaceStyle, macVibrancyAvailable);
  nativeTheme.themeSource = 'dark';
  const { width: screenWidth, height: screenHeight } = screen.getPrimaryDisplay().workAreaSize;
  const window = new BrowserWindow({
    icon: join(app.getAppPath(), process.platform === 'linux' ? 'build/linux.png' : 'build/icon.ico'),
    title: 'Amadeus',
    width: Math.min(1024, screenWidth),
    height: Math.min(700, screenHeight),
    backgroundColor: macVibrancyAvailable || activeMaterial !== 'none' ? '#00000000' : SOLID_BACKGROUND,
    // Electron extends the system material into the client area of a window without a standard title bar.
    ...(systemBackgroundAvailable && {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#00000000', symbolColor: '#F2F3F5', height: 48 },
      backgroundMaterial: activeMaterial,
    }),
    ...(macVibrancyAvailable && {
      transparent: true,
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 17 },
      vibrancy: activeMacVibrancy ?? 'popover',
      visualEffectState: 'active',
    }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  if (macVibrancyAvailable && !activeMacVibrancy) {
    window.setVibrancy(null);
  }
  function applyWindowSurface(next: Pick<Settings, 'interfaceStyle' | 'windowBackground'>) {
    if (window.isDestroyed()) return;
    if (systemBackgroundAvailable) {
      const material = getWindowMaterial(next as Settings, true);
      if (material !== activeMaterial) {
        window.setBackgroundColor(material === 'none' ? SOLID_BACKGROUND : '#00000000');
        window.setBackgroundMaterial(material);
        activeMaterial = material;
      }
    }
    if (macVibrancyAvailable) {
      const macVibrancy = getMacVibrancy(next.interfaceStyle, true);
      if (macVibrancy !== activeMacVibrancy) {
        window.setVibrancy(macVibrancy);
        activeMacVibrancy = macVibrancy;
      }
    }
  }

  const { webContents } = window;
  webContents.session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    permission === 'media' && contents === webContents && contents.getURL() === rendererUrl && details.isMainFrame && details.mediaType === 'audio');
  webContents.session.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(permission === 'media' && contents === webContents && contents.getURL() === rendererUrl
      && details.isMainFrame && 'mediaTypes' in details && details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio');
  });
  app.on('second-instance', () => {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  webContents.on('will-frame-navigate', (event) => event.preventDefault());
  webContents.on('will-redirect', (event) => event.preventDefault());
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const canSendEvent = () => !webContents.isDestroyed() && webContents.getURL() === rendererUrl;
  return { window, rendererUrl, canSendEvent, applyWindowSurface, systemBackgroundAvailable, macVibrancyAvailable };
}

export type MainWindow = ReturnType<typeof createMainWindow>;
