// Run with node scripts/bench-feed.mjs. Isolated hidden renderer, synthetic data only.
import { build } from 'vite';
import electron from 'electron';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'feed-bench-'));
const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { SessionFeed } from './src/renderer/src/session-feed.tsx';
import './src/renderer/src/styles.css';
import './src/renderer/src/preferences.css';
// The app normally sets this variable when applying the user's theme.
document.documentElement.style.setProperty('--accent', '#a02040');
function verifyBackground(photo) {
  const avatar = document.querySelector('.message-user-turn .account-avatar');
  const bg = getComputedStyle(avatar).backgroundColor;
  if ((bg === 'rgba(0, 0, 0, 0)') !== photo) throw Error('Unexpected avatar background: ' + bg);
}
const workspace = document.body.appendChild(document.createElement('div'));
workspace.className = 'workspace';
const wallpaper = document.createElement('div');
wallpaper.className = 'chat-wallpaper';
const root = createRoot(workspace.appendChild(document.createElement('div')));
const session = { id: 'a', turns: Array.from({length:500}, (_,i)=>({runId:String(i),prompt:i ? 'Test' : 'Long message '.repeat(80),answer:'',status:'done'})) };
const photo = color => btoa(String.fromCharCode(...Array(128*128).fill(color).flat()));
const red = photo([255,0,0,255]), blue = photo([0,0,255,255]);
const render = pixels => flushSync(()=>root.render(React.createElement(SessionFeed,{session,user:{name:'Test',pixels},ready:true})));
const start = performance.now();
render(red);
const ms = performance.now()-start;
const count = () => document.querySelectorAll('.account-avatar canvas').length;
const canvases = count();
async function verify(channel) {
  const nodes = [...document.querySelectorAll('.account-avatar canvas,.account-avatar img')];
  if(nodes.length!==500) throw Error('missing avatars');
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  for(const node of [nodes[0],nodes.at(-1)]) {
    if(node.decode) await node.decode();
    ctx.drawImage(node,0,0);
    if(ctx.getImageData(0,0,1,1).data[channel]!==255) throw Error('wrong account');
  }
}
function verifyBubbles() {
  const shell = document.body;
  shell.classList.add('app-shell');
  for (const withWallpaper of [false, true]) {
    if (withWallpaper) workspace.prepend(wallpaper);
    verifyTheme(withWallpaper);
    wallpaper.remove();
  }
}
function verifyTheme(withWallpaper) {
  const shell = document.body;
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  for (const theme of ['classic', 'liquid-glass']) {
    shell.dataset.interfaceStyle = theme;
    for (const [user, assistant] of [[25,75],[100,0],[0,100]]) {
      shell.style.setProperty('--user-opacity', user+'%');
      shell.style.setProperty('--assistant-opacity', assistant+'%');
      // Sliders scale the theme fill, not the opacity of the whole message.
      const userFill = theme === 'classic' ? 0.07 : 0.11;
      const assistantFill = withWallpaper ? 0.62 : 0;
      for (const [selector, pct] of [['.message-user', user * userFill], ['.assistant-bubble', assistant * assistantFill]]) {
        const style = getComputedStyle(document.querySelector(selector));
        ctx.clearRect(0,0,1,1);
        ctx.fillStyle = style.backgroundColor;
        ctx.fillRect(0,0,1,1);
        if (style.opacity !== '1' || Math.abs(ctx.getImageData(0,0,1,1).data[3] - pct*2.55) > 1)
          throw Error(theme+' '+selector+' expected '+pct+'%, got '+style.backgroundColor);
      }
    }
  }
}
window.check = async()=>{
  const dock = workspace.appendChild(document.createElement('footer'));
  dock.className = 'composer-dock';
  const composer = dock.appendChild(document.createElement('form'));
  composer.className = 'composer';
  for (const width of [1800, 1200, 360]) {
    workspace.style.width = width + 'px';
    for (const theme of ['classic', 'liquid-glass']) {
      document.body.dataset.interfaceStyle = theme;
      for (const mode of ['100%', '90cqi', '1240px', '900px']) {
        workspace.style.setProperty('--content-width', mode);
        const feed = workspace.querySelector('.feed-content').getBoundingClientRect();
        const box = composer.getBoundingClientRect();
        const cap = mode === '100%' ? width : mode === '90cqi' ? width * 0.9 : parseInt(mode);
        const expected = Math.min(cap, width - 2 * Math.max(12, Math.min(24, width * 0.025)));
        if (Math.abs(feed.width - expected) > 1 || Math.abs(feed.left - box.left) > 1 || Math.abs(box.width - expected) > 1)
          throw Error([theme, width, mode, expected, feed.width, box.width, feed.left, box.left].join(' '));
      }
    }
    workspace.style.removeProperty('--content-width');
    workspace.style.width = width + 'px';
    verifyBubbles();
    const message = workspace.querySelector('.message-user');
    if (message.scrollWidth > message.clientWidth + 1) throw Error('Long message overflow at ' + width);
  }
  await verify(0); verifyBackground(true);
  render(blue); await verify(2); verifyBackground(true);
  render(undefined); verifyBackground(false);
  if(count() || document.querySelector('.account-avatar img') || document.querySelector('.account-avatar').textContent!=='T') throw Error('stale photo');
  root.unmount(); return {canvases, mountMs:ms};
};`;
try {
  const id = join(process.cwd(),'feed-bench.jsx');
  const result = await build({configFile:false,define:{'process.env.NODE_ENV':'"production"'},logLevel:'error',plugins:[{name:'bench',resolveId:s=>s===id?id:null,load:s=>s===id?entry:null}],build:{write:false,lib:{entry:id,formats:['iife'],name:'bench'}}});
  const { output } = [result].flat()[0];
  writeFileSync(join(dir,'bench.js'),output.find(item=>item.type==='chunk').code);
  writeFileSync(join(dir,'bench.css'),output.find(item=>item.fileName.endsWith('.css')).source);
  writeFileSync(join(dir,'index.html'),`<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' data:"><link rel="stylesheet" href="bench.css"><body><script src="bench.js"></script>`);
  writeFileSync(join(dir,'main.cjs'),`const {app,BrowserWindow}=require('electron');
app.setPath('userData',__dirname);
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false});
 win.webContents.on('console-message',event=>console.log(event.message.slice(0,200)));
 await win.loadFile(__dirname+'/index.html');
 console.log(await win.webContents.executeJavaScript('window.check()'));app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});`);
  const run = spawnSync(electron,[join(dir,'main.cjs')],{stdio:'inherit',timeout:30000});
  process.exitCode=run.status??1;
} finally { rmSync(dir,{recursive:true,force:true,maxRetries:3}); }
