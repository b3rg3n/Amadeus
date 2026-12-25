import { BrowserWindow, WebContentsView, protocol, session } from 'electron';
import { randomUUID } from 'node:crypto';
import type { Bundle } from '../shared/artifacts';

protocol.registerSchemesAsPrivileged([{ scheme: 'artifact', privileges: { standard: true, secure: true } }]);
const mime: Record<string,string> = { js: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', txt: 'text/plain' };
const policy = "sandbox allow-scripts; default-src 'none'; script-src artifact: 'unsafe-inline'; style-src artifact: 'unsafe-inline'; img-src artifact: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; connect-src 'none'; object-src 'none'; worker-src 'none'";

let current: { token: string; view: WebContentsView } | undefined;
export function dismiss(token?: string) {
  if (current && (!token || current.token === token)) {
    const view = current.view;
    current = undefined;
    view.setVisible(false);
    view.webContents.close({waitForBeforeUnload: false});
  }
}
export function layout(parent: BrowserWindow, token: string, rect: Electron.Rectangle | null) {
  if (!current || current.token !== token) return;
  const {view} = current;
  if (!rect) return view.setVisible(false);
  const zoom = parent.webContents.getZoomFactor();
  const size = parent.getContentBounds();
  const x = Math.max(0, Math.round(rect.x * zoom)), y = Math.max(0, Math.round(rect.y * zoom));
  const width = Math.min(size.width - x, Math.round(rect.width * zoom));
  const height = Math.min(size.height - y, Math.round(rect.height * zoom));
  if (width < 1 || height < 1) return view.setVisible(false);
  view.setBounds({x,y,width,height});
  view.setVisible(true);
}
export function preview(parent: BrowserWindow, value: Bundle, token: string) {
  dismiss();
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
  const win = new WebContentsView({
    webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, devTools: false, disableDialogs: true, navigateOnDragDrop: false } });
  current = {token, view: win};
  win.setVisible(false);
  parent.contentView.addChildView(win);
  const wc = win.webContents;
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-frame-navigate', event => event.preventDefault());
  wc.on('will-redirect', event => event.preventDefault());
  wc.on('page-title-updated', event => event.preventDefault());
  wc.on('will-prevent-unload', event => event.preventDefault());
  const stop = () => dismiss(token);
  const host = parent.webContents;
  host.once('did-start-navigation', stop);
  host.once('destroyed', stop);
  host.once('render-process-gone', stop);
  wc.once('unresponsive', stop);
  wc.once('render-process-gone', stop);
  wc.once('destroyed', () => {
    host.off('did-start-navigation', stop);
    host.off('destroyed', stop);
    host.off('render-process-gone', stop);
    if (!parent.isDestroyed()) parent.contentView.removeChildView(win);
    resources.clear();
    isolated.protocol.unhandle('artifact');
    if (current?.token === token) current = undefined;
  });
  return wc.loadURL(origin + 'index.html').catch(error => { stop(); throw error; });
}
