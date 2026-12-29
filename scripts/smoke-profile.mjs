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
        const find = selector => wait(() => document.querySelector(selector));
        const toggle = await find('.workspace-header .sidebar-toggle');
        const sidebar = await find('#session-sidebar');
        const api = window.amadeus;
        if (!(await api.connections()).length) throw Error('Missing provider profiles');
        if ((await api.update('status')).phase !== 'disabled') throw Error('Unexpected unpackaged updater');
        const invalidAccount = await api.account({});
        if (invalidAccount.signedIn !== false || !invalidAccount.message) throw Error('Unexpected account validation');
        const invalidChat = await api.startChat({}).then(() => '', error => String(error));
        if (!invalidChat.includes('Некорректный запрос чата')) throw Error('Unexpected chat validation');
        const skills = await api.skillsList();
        if (!Array.isArray(skills.skills) || !skills.projectRules) throw Error('Invalid skills snapshot');
        if (!(await api.getWhisperStatus()).phase) throw Error('Missing Whisper status');
        const gitError = await api.repositories('not-selected').then(() => '', error => String(error));
        if (!gitError.includes('Выбран другой проект')) throw Error('Unexpected Git response: ' + gitError);
        const hidden = sidebar.inert;
        toggle.click();
        await wait(() => sidebar.inert !== hidden);
        if (sidebar.inert) {
          toggle.click();
          await wait(() => !sidebar.inert);
        }
        (await find('.new-session-button:enabled')).click();
        const input = await find('.workspace textarea:enabled');
        const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        setValue.call(input, 'Draft 1');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(() => input.value === 'Draft 1');
        const first = await find('.session-list .session-active');
        (await find('.new-session-button:enabled')).click();
        await wait(() => first.matches('.session-other') && input.value === '');
        first.click();
        await wait(() => input.value === 'Draft 1');
        (await find('.settings-icon-button:enabled')).click();
        const shell = await find('.app-shell');
        const original = shell.dataset.interfaceStyle;
        (await find('.interface-style-options button[aria-pressed="false"]')).click();
        await wait(() => shell.dataset.interfaceStyle !== original);
        (await button('Отмена')).click();
        await wait(() => shell.dataset.interfaceStyle === original && !document.querySelector('.settings-shell'));
        (await find('.settings-icon-button:enabled')).click();
        for (const id of ['api', 'skills', 'dictation', 'search', 'advanced']) {
          (await find('#settings-tab-' + id + ':enabled')).click();
          await find('#settings-tab-' + id + '[aria-selected="true"]');
          await find('#settings-panel-' + id + ':not([hidden])');
          if (id === 'api') await find('.settings-api-connections');
          if (id === 'dictation') {
            const filter = await wait(() => Array.from(document.querySelectorAll('#settings-panel-dictation textarea')).find(t => t.value === 'Дима Торжок'));
            setValue.call(filter, 'Слово'.repeat(200));
            filter.dispatchEvent(new Event('input', { bubbles: true }));
            await button('Сохранить настройки диктовки');
            if (!filter.offsetWidth || filter.getBoundingClientRect().right > innerWidth) throw Error('Filter layout');
          }
        }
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
