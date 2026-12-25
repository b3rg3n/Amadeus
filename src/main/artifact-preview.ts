import { BrowserWindow, protocol, session } from 'electron';
import { randomUUID } from 'node:crypto';
import type { Bundle } from '../shared/artifacts';

protocol.registerSchemesAsPrivileged([{ scheme: 'artifact', privileges: { standard: true, secure: true } }]);
const mime: Record<string,string> = { js: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', txt: 'text/plain' };
const policy = "sandbox allow-scripts; default-src 'none'; script-src artifact: 'unsafe-inline'; style-src artifact: 'unsafe-inline'; img-src artifact: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; connect-src 'none'; object-src 'none'; worker-src 'none'";

let current: BrowserWindow | undefined;
export function preview(parent: BrowserWindow, value: Bundle) {
  current?.destroy();
  const isolated = session.fromPartition('artifact-' + randomUUID(), { cache: false });
  const origin = 'artifact://preview/';
  const resources = new Map(value.files.map(f => [origin + f.path, f.content]));
  isolated.setPermissionRequestHandler((_wc, _p, reply) => reply(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on('will-download', event => event.preventDefault());
  isolated.webRequest.onBeforeRequest((details, reply) => reply({ cancel: !resources.has(details.url) }));
  isolated.protocol.handle('artifact', req => {
    const text = resources.get(req.url);
    if (text === undefined) return new Response(null, { status: 404 });
    return new Response(text, { headers: {
      'Content-Type': mime[req.url.split('.').pop()!] + '; charset=utf-8',
      'Content-Security-Policy': policy, 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store', 'X-DNS-Prefetch-Control': 'off',
    } });
  });
  const win = current = new BrowserWindow({ parent, width: 940, height: 720, title: 'Amadeus · Предпросмотр',
    webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, devTools: false, disableDialogs: true, navigateOnDragDrop: false } });
  win.removeMenu();
  const wc = win.webContents;
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-frame-navigate', event => event.preventDefault());
  wc.on('will-redirect', event => event.preventDefault());
  wc.on('page-title-updated', event => event.preventDefault());
  wc.on('will-prevent-unload', event => event.preventDefault());
  win.on('unresponsive', () => win.destroy());
  win.on('closed', () => {
    resources.clear();
    isolated.protocol.unhandle('artifact');
    if (current === win) current = undefined;
  });
  return win.loadURL(origin + 'index.html');
}
