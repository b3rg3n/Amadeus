// Run after npm run build. Never use the installed profile or system clipboard.
import electron from 'electron';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'amadeus-smoke-'));
try {
  const entry = join(dir, 'main.cjs');
  writeFileSync(entry, `
const { app, clipboard } = require('electron');
app.setPath('userData', __dirname);
app.setVersion(require(process.cwd() + '/package.json').version);
let copied = '';
clipboard.writeText = text => { copied = text; };
setTimeout(() => app.exit(2), 20000);
app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const report = await win.webContents.executeJavaScript(\`(async () => {
        async function wait(find) {
          for (let i=0; i<80; i++) {
            const found = find();
            if (found) return found;
            await new Promise(r=>setTimeout(r,50));
          }
          throw Error('Missing: ' + find);
        }
        const button = text => wait(()=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===text && !b.disabled));
        (await button('Настройки')).click();
        (await wait(()=>document.querySelector('#settings-tab-advanced'))).click();
        (await button('Показать диагностику')).click();
        const copy = await button('Скопировать диагностику');
        const text = copy.closest('fieldset').querySelector('pre').textContent;
        copy.click();
        await wait(()=>document.body.textContent.includes('Диагностика скопирована.'));
        return text;
      })()\`);
      if (copied !== report || !report.startsWith('Amadeus '+app.getVersion()) || report.includes(__dirname) || report.includes('NaN')) throw Error('Unexpected diagnostics');
      console.log(report);
      app.exit(0);
    } catch(e) { console.error(e); app.exit(1); }
  });
});
require(process.cwd()+'/out/main/index.js');`);
  const env = { ...process.env };
  delete env.ELECTRON_RENDERER_URL;
  delete env.AMADEUS_API_ENV;
  const result = spawnSync(electron, [entry], { env, stdio:'inherit', timeout:25000 });
  process.exitCode = result.status ?? 1;
} finally { rmSync(dir,{recursive:true,force:true,maxRetries:5}); }
