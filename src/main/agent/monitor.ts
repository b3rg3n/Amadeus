/// <reference types="electron-vite/node" />
import monitorPage from './monitor.html?asset';
import type { Frame } from './desktop';
import { BrowserWindow, globalShortcut, desktopCapturer, screen, nativeImage } from 'electron';

// Isolated, local-only stream. Only sample when the model is ready for its next turn.
export async function openMonitor(signal:AbortSignal, stop:()=>void) {
  signal.throwIfAborted();
  const primary = screen.getPrimaryDisplay();
  const hotkey = 'Control+Alt+Shift+F12';
  let registered = false;
  const win = new BrowserWindow({...primary.bounds, transparent:true, focusable:false, hasShadow:false, enableLargerThanScreen:true,
    show:false,frame:false,resizable:false,minimizable:false,alwaysOnTop:true,skipTaskbar:true,
    webPreferences:{partition:'amadeus-monitor',sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});
  const wc = win.webContents;
  const session = wc.session;
  let disposed = false;
  const close = () => {
    if (disposed) return;
    disposed = true;
    if (registered) globalShortcut.unregister(hotkey);
    signal.removeEventListener('abort',close);
    session.setDisplayMediaRequestHandler(null);
    if (!win.isDestroyed()) win.destroy();
  };
  const cancel = () => { if (!disposed) { close(); stop(); } };
  signal.addEventListener('abort',close,{once:true});
  win.once('closed', cancel);
  wc.once('render-process-gone',cancel);
  wc.on('will-navigate', e => e.preventDefault());
  wc.setWindowOpenHandler(() => ({action:'deny'}));
  const timeout = setTimeout(cancel,15000);
  try {
    registered = globalShortcut.register(hotkey, cancel);
    if (!registered) throw Error('Горячая клавиша остановки Ctrl+Alt+Shift+F12 занята');
    win.setIgnoreMouseEvents(true);
    win.setContentProtection(true);
    win.setAlwaysOnTop(true,'screen-saver');
    await win.loadFile(monitorPage);
    signal.throwIfAborted();
    win.showInactive();
    let granted = false;
    session.setDisplayMediaRequestHandler(async (req, callback) => {
      if (disposed || granted || req.frame !== wc.mainFrame || req.audioRequested || !req.videoRequested) return callback({});
      granted = true;
      const sources = await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:0,height:0}}).catch(()=>[]);
      const video = sources.find(s=>s.display_id === String(primary.id));
      callback(!disposed && video ? {video} : {});
    });
    // Keep stop independent of generation, including while a network request is pending.
    void wc.executeJavaScript(`new Promise(resolve=>{
      window.endShare=()=>resolve(true);
    })`).then(cancel,cancel);
    await wc.executeJavaScript(`(async()=>{
      const video=document.querySelector('video');
      const stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:8,max:12}},audio:false});
      const track=stream.getVideoTracks()[0];
      track.onended=window.endShare;
      video.srcObject=stream;
      await video.play();
      const canvas=document.createElement('canvas');
      window.sample=()=>{
        if(track.readyState!=='live'||track.muted||video.readyState<2) throw Error('Stream paused');
        canvas.width=video.videoWidth;canvas.height=video.videoHeight;
        canvas.getContext('2d').drawImage(video,0,0);
        return canvas.toDataURL('image/png');
      };
    })()`,true);
    signal.throwIfAborted();
    async function capture(s:AbortSignal):Promise<Frame> {
      s.throwIfAborted();
      if (disposed || screen.getPrimaryDisplay().id !== primary.id || !win.isVisible()) throw Error('Stream unavailable');
      const url:string = await wc.executeJavaScript('window.sample()');
      s.throwIfAborted();
      const full = nativeImage.createFromDataURL(url);
      if (full.isEmpty()) throw Error('Empty frame');
      const original=full.getSize();
      const scale=Math.min(1,1600/original.width,1200/original.height);
      const image=full.resize({width:Math.round(original.width*scale),height:Math.round(original.height*scale)});
      return {...image.getSize(),original,png:url.slice(url.indexOf(',')+1),url:'data:image/jpeg;base64,'+image.toJPEG(85).toString('base64')};
    }
    return {capture,close};
  } catch (error) { close(); throw error; }
  finally { clearTimeout(timeout); }
}
