import { projectList, cloudProject } from '../shared/account-data';
import { app, net, safeStorage } from 'electron';
import { join } from 'node:path';
import { existsSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { z } from 'zod';
import { avatarPixels, command, profile, sessions, type AccountState } from '../shared/account';

import { ChatSync } from './chat-sync';
import { factContext } from './fact-memory';

import type { ExternalSearch } from './providers/search';
import { parseMessageLink } from '../shared/message-link';

const searchPage = z.object({ results: z.array(z.object({
  title: z.string().max(300), url: z.string().max(2048), snippet: z.string().max(1000),
})).max(10) });
const avatarRoute = '/media/avatar';

const pair = z.object({ access_token: z.string().min(1), refresh_token: z.string().length(43), expires_in: z.number() });
class Notice extends Error {}
class HttpError extends Error {
  constructor(readonly status: number) { super(); }
}

import type { WorkspaceStore } from './workspace-store';
import { chatChange, snapshot, fields, rows, pageSize, type DataCommand, type AccountData } from '../shared/account-data';

export function createAccount(production = app.isPackaged || process.env.AMADEUS_API_ENV === 'production',
  workspace?: Pick<WorkspaceStore, 'exportChat' | 'importChat'>,
  confirmCopy?: (service: 'polza' | 'plusvibe', email: string, origin: string) => Promise<string | undefined>,
  restore?: (service: 'polza' | 'plusvibe', email: string, key: string) => Promise<boolean>) {
  const origin = production ? 'https://ai.studymanager.site' : 'https://localhost:7030';
  const file = join(app.getPath('userData'), production ? 'ai.studymanager.site.session' : 'localhost-7030.session');
  let access = '';
  let expires = 0;
  let user: AccountState['user'];
  let queue = Promise.resolve();
  const removedChats = new Set<string>();
  let sync: ChatSync | undefined;
  let owner: string | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let syncError: string | undefined;

  let smart = false;
  let revision = 0;
  let promptEnabled = false;
  let prompt = '';
  const promptMarker = () => `${file}.${owner}.prompt-enabled`;
  let memoryEnabled = false;
  let context = '';
  let memoryError: string | undefined;
  const marker = () => `${file}.${owner}.memory-enabled`;

  function applyProfile({ facts, systemPrompt }: import('../shared/account-data').ProfileFields) {
    prompt = promptEnabled ? systemPrompt.trim() : '';
    context = '';
    memoryError = undefined;
    if (!memoryEnabled) return;
    context = factContext(facts);
  }

  async function refreshProfile() {
    context = '';
    memoryError = undefined;
    prompt = '';
    if (!memoryEnabled && !promptEnabled) return;
    try { applyProfile(fields.parse(await authorized('/profile'))); }
    catch (error) {
      if (error instanceof HttpError && error.status === 401) throw error;
      memoryError = 'Контекст профиля недоступен. Открой профиль для повторной загрузки.';
    }
  }

  function resetSync() {
    removedChats.clear();
    promptEnabled = false;
    prompt = '';
    smart = false;
    revision++;
    memoryEnabled = false;
    context = '';
    memoryError = undefined;
    clearTimeout(retry);
    retry = undefined;
    sync = undefined;
    owner = undefined;
    syncError = undefined;
  }

  function forget() {
    rmSync(file, { force: true });
    access = '';
    user = undefined;
    resetSync();
  }

  async function request(path: string, body?: unknown, token?: string, method = body ? 'POST' : 'GET', signal?: AbortSignal) {
    const route = path.startsWith('/') ? path : `/auth/${path}`;
    const response = await net.fetch(`${origin}/api/v1${route}`, {
      method, redirect: 'error', credentials: 'omit', cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
      headers: {
        ...(!!body && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new HttpError(response.status);
    return response.status === 204 ? null : response.json();
  }
  async function issue(path: 'login' | 'register' | 'refresh', body?: unknown) {
    const storageError = new Notice('Защищённое хранилище недоступно. Проверь доступ к нему.');
    if (!safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) throw storageError;
    if (path === 'refresh') {
      try { body = { refreshToken: safeStorage.decryptString(readFileSync(file)) }; }
      catch { throw storageError; }
    }
    const data = pair.parse(await request(path, body));
    try {
      writeFileSync(file + '.tmp', safeStorage.encryptString(data.refresh_token), { mode: 0o600 });
      renameSync(file + '.tmp', file);
    } catch {
      await request('logout', {}, data.access_token).catch(() => {});
      throw storageError;
    }
    access = data.access_token;
    expires = Date.now() + (data.expires_in - 30) * 1000;
  }

  async function authorized(path: string, body?: unknown, method?: string, signal?: AbortSignal) {
    if (!access || Date.now() >= expires) await issue('refresh');
    try { return await request(path, body, access, method, signal); }
    catch (error) {
      if (!(error instanceof HttpError && error.status === 401)) throw error;
      // Wrong current password and expired JWT both produce 401.
      await issue('refresh');
      try { return await request(path, body, access, method, signal); }
      catch (retry) {
        if (path === 'change-password' && retry instanceof HttpError && retry.status === 401)
          throw new Notice('Неверный текущий пароль.');
        throw retry;
      }
    }
  }
  async function data(input: DataCommand): Promise<AccountData> {
    if (input.op === 'model-preferences') {
      if (!user || owner !== input.owner) throw new Notice('Проверь аккаунт.');
      const { service, favorites, backgroundModel, preferencesVersion } = input;
      try {
        await authorized(`/providers/${input.id}/preferences`, { service, favorites, backgroundModel, preferencesVersion }, 'PUT');
        if (input.verify && owner === input.owner) {
          const saved = rows.providers.parse(await authorized(`/providers/${input.id}`));
          if (saved.id !== input.id || saved.service !== service || !saved.preferencesVersion ||
              JSON.stringify(saved.favorites) !== JSON.stringify(favorites) || (saved.backgroundModel ?? null) !== backgroundModel)
            throw new Notice('Настройки изменились. Обнови список и сравни версии.');
          return { saved };
        }
      } catch (error) {
        if (error instanceof HttpError && [404, 409].includes(error.status))
          throw new Notice('Запись изменилась или недоступна. Обнови список и сравни настройки заново.');
        throw error;
      }
      return {};
    }
    if (input.op === 'restore-key') {
      if (!user || owner !== input.owner || !restore) throw new Notice('Проверь аккаунт.');
      const { id, service, password } = input;
      const response = await authorized(`/providers/${id}/restore`, { service, password }).catch(error => {
        if (error instanceof HttpError) {
          if (error.status === 403) throw new Notice('Неверный пароль аккаунта.');
          if (error.status === 404) throw new Notice('Копия недоступна. Обнови список и проверь версию API.');
          if (error.status === 422) throw new Notice('Сервер не смог расшифровать копию.');
        }
        throw error;
      });
      const result = z.object({ id: z.literal(id), service: z.literal(service), key: z.string().min(1).max(4096) }).safeParse(response);
      if (!result.success || owner !== input.owner) throw new Notice('Копия не подходит для этого подключения.');
      const saved = await restore(service, user.email, result.data.key).catch(() => {
        throw new Notice('Проверь формат ключа и доступность защищённого хранилища.');
      });
      if (!saved) throw new Notice('Восстановление отменено.');
      return {};
    }
    if (input.op === 'copy-key') {
      const { service } = input;
      if (!user || input.owner !== owner || !confirmCopy) throw new Notice('Проверь аккаунт.');
      const key = await confirmCopy(service, user.email, origin);
      if (!key || owner !== input.owner) throw new Notice('Копирование отменено или ключ недоступен.');
      const name = service === 'polza' ? 'Polza.ai' : 'PlusVibeAPI';
      return data({ op: 'save', target: { kind: 'providers', body: { name, service, key } } });
    }
    if (input.op === 'changes' || input.op === 'delete-everywhere') {
      if (!sync?.enabled || owner !== input.owner) throw new Notice('Проверь аккаунт и автосинхронизацию.');
      if (input.op === 'changes') {
        const changes = chatChange.array().max(100).parse(await authorized(`/sessions/changes?after=${input.after}`));
        for (const row of changes) if (row.removed) removedChats.add(`${input.owner}:${row.syncKey}`);
        return { changes };
      }
      await authorized(`/sessions/${input.id}/everywhere?revision=${input.revision}`, undefined, 'DELETE');
      return {};
    }
    if (input.op === 'rename-chat') {
      if (!sync?.enabled || owner !== input.owner) throw new Notice('Проверь аккаунт и автосинхронизацию.');
      const { title, expectedTitle } = input;
      await authorized(`/sessions/${input.id}/title`, { title, expectedTitle }, 'PATCH');
      return {};
    }
    if (input.op === 'projects') {
      if (!user || owner !== input.owner) throw new Notice('Проверь аккаунт.');
      const { id, value } = input;
      if (!id && !value) return { projects: projectList.parse(await authorized('/projects')) };
      try {
        const response = await authorized(id ? `/projects/${id}` : '/projects', value, value ? (id ? 'PUT' : 'POST') : 'GET');
        return { project: cloudProject.parse(response) };
      } catch (e) {
        if (e instanceof HttpError && e.status === 409) throw new Notice('Проект изменился. Сверь версии повторно.');
        throw e;
      }
    }
    if (input.op === 'compare') {
      if (owner !== input.owner) throw new Notice('Другой аккаунт.');
      return { comparison: snapshot.parse(await authorized(`/sessions/${input.id}/snapshot`)) };
    }
    if (input.op === 'pull') {
      if (!workspace || !sync?.enabled || owner !== input.owner) throw new Notice('Проверь аккаунт и автосинхронизацию.');
      const last = input.localId && sync.tracked[input.localId];
      if (input.localId && (!last || sync.pending.includes(input.localId))) throw new Notice('Сначала дождись отправки локальной истории.');
      const copy = snapshot.parse(await authorized(`/sessions/${input.id}/snapshot`));
      if (copy.syncKey !== input.syncKey || owner !== input.owner) throw new Notice('Обнови список чатов.');
      const imported = await workspace.importChat(copy, { localId: input.localId, last }, input.owner).catch(() => {
        throw new Notice('Не удалось объединить истории. Проверь локальный чат или открой отдельную копию через «Облачные чаты».');
      });
      sync.track(imported.id, copy);
      return { imported };
    }
    if (input.op === 'upload' || input.op === 'download') {
      if (!workspace) throw new Notice('История недоступна.');
      if (input.op === 'download') {
        const copy = snapshot.safeParse(await authorized(`/sessions/${input.id}/snapshot`));
        if (!copy.success) throw new Notice('Сервер вернул неподдерживаемый формат чата.');
        const imported = await workspace.importChat(copy.data, undefined, owner).catch(() => { throw new Notice('Не удалось записать чат на диск.'); });
        sync?.track(imported.id, copy.data);
        return { imported };
      }
      const local = await workspace.exportChat(input.id).catch(() => { throw new Notice('Не удалось прочитать чат.'); });
      await upload(local);
      sync?.track(input.id, local);
      return { uploaded: local.turns.length, skipped: local.skipped };
    }
    if (input.op === 'profile') {
      if (!input.body) {
        const profile = fields.parse(await authorized('/profile'));
        applyProfile(profile);
        return { profile };
      }
      const body = { ...input.body, name: input.body.name.trim() };
      await authorized('/profile', body, 'PUT');
      applyProfile(body);
      if (user) user = { ...user, name: body.name };
      return { profile: body };
    }
    const { target } = input;
    const path = target.kind === 'messages' ? `/sessions/${target.sessionId}/messages` : `/${target.kind}`;
    const schema = rows[target.kind];
    if (input.op === 'list') {
      const page = await authorized(`${path}?offset=${input.offset}&limit=${pageSize}`);
      return { items: schema.array().parse(page) };
    }
    if (input.op === 'delete') await authorized(`${path}/${input.id}`, undefined, 'DELETE');
    else if (input.id) await authorized(`${path}/${input.id}`, input.target.body, target.kind === 'providers' ? 'PATCH' : 'PUT');
    else return { saved: schema.parse(await authorized(path, input.target.body)) };
    return {};
  }

  async function upload(local: Awaited<ReturnType<WorkspaceStore['exportChat']>>) {
    if (local.cacheOwner && local.cacheOwner !== owner) throw new Notice('Другой аккаунт.');
    if (removedChats.has(`${owner}:${local.syncKey}`)) throw new Notice('Эта копия удалена из аккаунта. История останется на устройстве.');
    if (!local.turns.length) throw new Notice('Нет завершённых текстовых пар для отправки.');
    const copy = snapshot.safeParse(local);
    if (!copy.success) throw new Notice('Проверь формат и размер истории: до 500 пар, до 524288 символов на сообщение.');
    const { syncKey, ...body } = copy.data;
    if (Buffer.byteLength(JSON.stringify(body)) > 8388608) throw new Notice('Текст чата превышает 8 МиБ.');
    await authorized(`/sessions/sync/${syncKey}`, body, 'PUT');
  }

  function scheduleRetry(delay = 30000) {
    if (!sync?.pending.length || retry || !workspace) return;
    retry = setTimeout(() => {
      retry = undefined;
      const id = sync?.pending[0];
      if (id) void enqueueSync(sync, id);
    }, delay);
    retry.unref();
  }

  function enqueueSync(source: ChatSync | undefined, id: string, runId?: string) {
    queue = queue.then(async () => {
      if (!source?.enabled || source !== sync || !workspace || !existsSync(file)) return;
      // A manual upload or newer turn can complete while a retry waits in the account queue.
      if (!runId && !source.pending.includes(id)) return;
      const local = await workspace.exportChat(id).catch(() => undefined);
      if (!local || !source.accepts(id, local, runId)) {
        if (!runId) {
          if (!local) source.stop(id);
          else source.pauseRetry(id);
        }
        return;
      }
      source.track(id, local, true);
      try {
        await upload(local);
        source.track(id, local);
        syncError = undefined;
      } catch (error) {
        if (error instanceof HttpError && error.status === 401) return forget();
        if (error instanceof Notice) source.stop(id, error.message);
        else if (error instanceof HttpError && error.status < 500 && ![408, 429].includes(error.status)) {
          source.stop(id, error.status === 409
            ? 'Истории разошлись. Открой серверную копию отдельно.'
            : `Не удалось сохранить чат (HTTP ${error.status}). Попробуй сохранить вручную.`);
        } else {
          // Keep the failed item behind other pending chats.
          scheduleRetry();
          return;
        }
      }
    }).catch(() => { syncError = 'Не удалось сохранить состояние синхронизации.'; })
      .finally(() => scheduleRetry(syncError ? 30000 : 1000));
    return queue;
  }

  function state(message?: string): AccountState {
    return { signedIn: existsSync(file), user, message: message ?? syncError,
      memory: owner ? { promptEnabled, smart, enabled: memoryEnabled, error: memoryError } : undefined,
      sync: sync && owner ? { owner, enabled: sync.enabled, pending: sync.pending.length, error: sync.error, tracked: sync.tracked } : undefined };
  }

  async function execute(input: unknown): Promise<AccountState> {
    const parsed = command.safeParse(input);
    if (!parsed.success) return state('Проверь заполнение полей.');
    const { action, ...values } = parsed.data;
    try {
      if (action === 'forget') {
        forget();
        return state('Сессия удалена только с устройства.');
      }
      if (action === 'login' || action === 'register') {
        if (existsSync(file)) return state('Сначала выйди из аккаунта.');
        await issue(action, values);
      } else if (!existsSync(file)) return state();
      else if (parsed.data.action === 'remember' || parsed.data.action === 'remember-history') {
        if (!smart || owner !== parsed.data.owner) return state('Аккаунт или режим памяти изменился.');
        const latest = fields.parse(await authorized('/profile'));
        applyProfile(latest);
        const facts = { ...latest.facts };
        const items = parsed.data.action === 'remember' ? [parsed.data] : parsed.data.items;
        for (const { key, value, previous } of items) {
          const match = Object.keys(facts).find(k => k.trim().toLowerCase() === key.toLowerCase());
          if (key in Object.prototype || (match !== undefined && match !== key) || facts[key] !== previous)
            return state('Факт изменился. Проверь профиль.');
          facts[key] = value;
        }
        const count = Object.keys(facts).length;
        if (count > 500) return state(`В профиле получится ${count} фактов из 500. Убери ${count - 500} новых фактов из выбора.`);
        const body = fields.safeParse({ ...latest, facts });
        if (!body.success) return state('Проверь лимит в 500 фактов.');
        await data({ op: 'profile', body: body.data });
        return { ...state(), remembered: true };
      } else if (parsed.data.action === 'prompt') {
        if (!owner || owner !== parsed.data.owner) return state('Аккаунт изменился.');
        try {
          if (parsed.data.enabled) writeFileSync(promptMarker(), '1');
          else rmSync(promptMarker(), { force: true });
        } catch { return state('Не удалось изменить настройку промпта.'); }
        promptEnabled = parsed.data.enabled;
        await refreshProfile();
        return state();
      } else if (parsed.data.action === 'memory') {
        if (!owner || owner !== parsed.data.owner) return state('Аккаунт изменился.');
        try {
          if (parsed.data.enabled) writeFileSync(marker(), parsed.data.smart ? 'smart' : '1');
          else rmSync(marker(), { force: true });
        } catch { return state('Не удалось изменить настройку памяти на устройстве.'); }
        revision++;
        memoryEnabled = parsed.data.enabled;
        smart = memoryEnabled && !!parsed.data.smart;
        await refreshProfile();
        return state();
      } else if (parsed.data.action === 'batch-upload') {
        const { id, last } = parsed.data;
        if (!workspace || !sync || parsed.data.owner !== owner) return state('Аккаунт изменился. Проверь профиль.');
        const local = await workspace.exportChat(id).catch(() => undefined);
        if (!local || local.turns.at(-1)?.runId !== last) return { ...state(), batchResult: 'changed' };
        try {
          await upload(local);
        } catch (error) {
          if (error instanceof HttpError && error.status === 409) return { ...state(), batchResult: 'conflict' };
          if (error instanceof Notice || (error instanceof HttpError && [400, 413].includes(error.status)))
            return { ...state(), batchResult: 'invalid' };
          throw error;
        }
        sync.track(id, local);
        return { ...state(), batchResult: 'saved' };
      } else if (parsed.data.action === 'auto-sync') {
        if (!sync) return state('Сначала открой профиль.');
        sync.toggle(parsed.data.enabled);
        syncError = undefined;
        return state();
      } else if (parsed.data.action === 'avatar') {
        if (!user) return state('Сначала открой профиль.');
        const { pixels } = parsed.data;
        if (pixels) await authorized(avatarRoute, { pixels }, 'PUT');
        else await authorized(avatarRoute, undefined, 'DELETE');
        user = { ...user, pixels: pixels ?? undefined };
        return state();
      } else if (parsed.data.action === 'data') {
        if (parsed.data.owner && parsed.data.owner !== owner) return state('Аккаунт изменился.');
        const result = await data(parsed.data.request);
        return { ...state(), data: result };
      } else if (action === 'sessions') {
        return { ...state(), sessions: sessions.parse(await authorized(action)) };
      } else if (action !== 'me') {
        await authorized(action, values);
        forget();
        return state(action === 'change-password' ? 'Пароль изменён. Войди заново.' : 'Выход выполнен.');
      }
      const me = await authorized('me');
      user = profile.parse(me);
      const id = z.uuid().safeParse(me.id);
      if (workspace && id.success && owner !== id.data) {
        resetSync();
        try {
          sync = new ChatSync(`${file}.${id.data}.sync.json`);
          owner = id.data;
          scheduleRetry(1000);
        } catch { syncError = 'Не удалось прочитать настройки. Автосинхронизация приостановлена.'; }
      }
      if (!id.success) resetSync();
      promptEnabled = !!owner && existsSync(promptMarker());
      const mode = owner && existsSync(marker()) ? readFileSync(marker(), 'utf8') : '';
      smart = mode === 'smart';
      memoryEnabled = smart || mode === '1';
      await refreshProfile();
      if (me.avatar === `/api/v1${avatarRoute}`) {
        const image = await authorized(avatarRoute);
        user.pixels = avatarPixels.parse(image.pixels);
      }
      return state();
    } catch (error) {
      if (error instanceof Notice) return state(error.message);
      if (error instanceof HttpError) {
        switch (error.status) {
          case 401:
            if (!existsSync(file)) return state('Неверная почта или пароль.');
            forget();
            return state('Сессия завершена. Войди заново.');
          case 403: return state(action === 'register' ? 'Регистрация отключена.' : 'Доступ запрещён.');
          case 404: return state('Запись или метод API не найдены. Обнови данные.');
          case 502: case 504: return state('Нет ответа от сервиса или формат ответа не поддерживается.');
          case 413: return state('Превышен размер запроса.');
          case 409: return state(action === 'data' ? 'Истории разошлись или копия защищена от изменений. Открой серверную версию отдельно.' : 'Эта почта уже зарегистрирована.');
          case 400: return state('Проверь данные запроса.');
          case 429: return state('Слишком много запросов. Попробуй позже.');
        }
      }
      return state('Не удалось связаться с Amadeus API. Локальные функции доступны.');
    }
  }

  // Serialize rotation and logout so late responses cannot revive a closed session.
  function call(input: unknown) {
    const result = queue.then(() => execute(input)).catch(() => state('Ошибка локального хранилища.'));
    queue = result.then(() => {});
    return result;
  }
  function beginRun(id: string, runId: string) {
    const source = sync?.enabled ? sync : undefined;
    return () => enqueueSync(source, id, runId);
  }
  function startSuggestion() {
    if (!owner || !smart || memoryError) return;
    const version = revision;
    const snapshot = context;
    return { owner, context, current: () => smart && version === revision && context === snapshot && !memoryError };
  }
  function search(): ExternalSearch {
    const current = owner;
    return {
      kind: 'external', name: 'Amadeus Search',
      execute(query, signal, limit = 5) {
        const result = queue.then(async () => {
          signal.throwIfAborted();
          if (!current || current !== owner) return { error: 'Для поиска войди в свой аккаунт Amadeus.' };
          try {
            const page = await authorized('/search', { query, limit }, 'POST', signal);
            const { results } = searchPage.parse(page);
            return { query, results: results.filter(hit => parseMessageLink(hit.url)).slice(0, limit) };
          } catch (error) {
            signal.throwIfAborted();
            if (error instanceof HttpError && error.status === 429)
              return { error: 'Достигнут лимит Amadeus Search. Повтори через минуту.' };
            return { error: 'Amadeus Search недоступен. Проверь подключение и вход в аккаунт.' };
          }
        });
        queue = result.then(() => {}, () => {});
        return result;
      },
    };
  }
  return Object.assign(call, { beginRun, startSuggestion, search, prompt: (mode: string) => mode === 'chat' || mode === 'agent' ? prompt : '', memory: () => context });
}
