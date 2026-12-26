import { cloudAppearance } from '../shared/settings';
import { expenseRows, projectList, cloudProject, DEFAULT_MEDIA_CONSENT, mediaConsentSchema, mediaItemSchema, mediaQuotaSchema, type MediaConsent } from '../shared/account-data';
import { attachmentKind, decodeAttachment, type Attachment } from '../shared/attachment';
import { createHash } from 'node:crypto';
import { app, net, safeStorage } from 'electron';
import { join } from 'node:path';
import { existsSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { z } from 'zod';
import { wallpaper, avatarPixels, command, profile, sessions, type AccountState } from '../shared/account';

import { ChatSync } from './chat-sync';
import { factContext } from './fact-memory';
import { observeFacts } from './fact-log';

import type { ExternalSearch } from './providers/search';
import { parseMessageLink } from '../shared/message-link';

const maxQueryLength = 512;
const searchErrors: Record<number, string> = {
  400: 'Amadeus Search отклонил параметры поиска.',
  401: 'Войди в Amadeus заново для поиска.',
  403: 'Нет доступа к Amadeus Search.',
  429: 'Достигнут лимит Amadeus Search. Повтори через минуту.',
  502: 'Сервер Amadeus не получил корректный ответ от SearXNG.',
  503: 'Поиск SearXNG недоступен на сервере Amadeus.',
  504: 'Истекло время ожидания ответа поиска.',
};
const searchPage = z.object({ results: z.array(z.object({
  title: z.string().max(300), url: z.string().max(2048), snippet: z.string().max(1000),
})).max(10) });
const avatarRoute = '/media/avatar';

const pair = z.object({ access_token: z.string().min(1), refresh_token: z.string().length(43), expires_in: z.number() });
class Notice extends Error {}
class HttpError extends Error {
  constructor(readonly status: number) { super(); }
}

import { MissingSessionError, type WorkspaceStore } from './workspace-store';
import { chatChange, snapshot, fields, rows, pageSize, type DataCommand, type AccountData } from '../shared/account-data';

export function createAccount(production = app.isPackaged || process.env.AMADEUS_API_ENV === 'production',
  workspace?: Pick<WorkspaceStore, 'exportChat' | 'importChat'> & Partial<Pick<WorkspaceStore, 'hydrateAttachment' | 'recordAttachmentIds' | 'pullPrefix'>>,
  confirmCopy?: (service: 'polza' | 'plusvibe', email: string, origin: string, replace?: { id: string; name: string }) => Promise<string | undefined>,
  restore?: (service: 'polza' | 'plusvibe', email: string, key: string) => Promise<boolean>,
  onTransfer?: (update: import('../shared/account').ChatTransfer) => void) {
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
  const filterFile = () => `${file}.${owner}.fact-filter.json`;
  let filter: import('../shared/fact-selection').FactFilter = { selective: false, pins: [] };
  function loadFilter() {
    filter = { selective: false, pins: [] };
    if (!owner || !existsSync(filterFile())) return;
    try {
      const saved = command.parse(JSON.parse(readFileSync(filterFile(), 'utf8')));
      if (saved.action !== 'fact-filter' || saved.owner !== owner) throw new Error();
      filter = { selective: saved.selective, pins: saved.pins };
    } catch {
      filter = { selective: true, pins: [] };
      syncError = 'Не удалось прочитать фильтр памяти. Проверь настройки подбора фактов.';
    }
  }
  let revision = 0;
  let promptEnabled = false;
  let prompt = '';
  const promptMarker = () => `${file}.${owner}.prompt-enabled`;
  let memoryEnabled = false;
  let context = '';
  let memoryError: string | undefined;
  const marker = () => `${file}.${owner}.memory-enabled`;
  let mediaConsent: MediaConsent = { ...DEFAULT_MEDIA_CONSENT };
  const mediaConsentFile = () => `${file}.${owner}.media-consent.json`;

  function loadMediaConsent(): MediaConsent {
    if (!owner || !existsSync(mediaConsentFile())) return { ...DEFAULT_MEDIA_CONSENT };
    try { return mediaConsentSchema.parse(JSON.parse(readFileSync(mediaConsentFile(), 'utf8'))); }
    catch { return { ...DEFAULT_MEDIA_CONSENT }; }
  }

  function mediaAllowed(file: Attachment): boolean {
    const kind = attachmentKind(file);
    return kind === 'image' ? mediaConsent.images : kind === 'audio' ? mediaConsent.audio : mediaConsent.documents;
  }

  function attachmentBytes(file: Exclude<Attachment, { type: 'cloud' }>): Buffer {
    return file.type === 'text' ? Buffer.from(file.content, 'utf8') : Buffer.from(file.content, 'base64');
  }

  function applyProfile({ facts, systemPrompt }: import('../shared/account-data').ProfileFields,
    options?: Parameters<typeof observeFacts>[2]) {
    prompt = promptEnabled ? systemPrompt.trim() : '';
    context = memoryEnabled ? factContext(facts) : '';
    memoryError = undefined;
    return owner ? observeFacts(`${file}.${owner}.fact-log`, facts, options) : undefined;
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
    filter = { selective: false, pins: [] };
    revision++;
    memoryEnabled = false;
    context = '';
    memoryError = undefined;
    mediaConsent = { ...DEFAULT_MEDIA_CONSENT };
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
    if (response.status === 204 && path.startsWith('/sessions/sync/')) return response.headers.get('X-Chat-Revision');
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

  async function requestRaw(path: string, method: 'GET' | 'PUT', bytes?: Buffer, token?: string, signal?: AbortSignal) {
    const response = await net.fetch(`${origin}/api/v1${path}`, {
      method, redirect: 'error', credentials: 'omit', cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000),
      headers: {
        ...(bytes !== undefined && { 'Content-Type': 'application/octet-stream' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: bytes ? new Uint8Array(bytes) : undefined,
    });
    if (!response.ok) throw new HttpError(response.status);
    return response;
  }

  async function authorizedRaw(path: string, method: 'GET' | 'PUT', bytes?: Buffer, signal?: AbortSignal) {
    if (!access || Date.now() >= expires) await issue('refresh');
    try { return await requestRaw(path, method, bytes, access, signal); }
    catch (error) {
      if (!(error instanceof HttpError && error.status === 401)) throw error;
      await issue('refresh');
      return requestRaw(path, method, bytes, access, signal);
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
      const key = await confirmCopy(service, user.email, origin, input.replace);
      if (!key || owner !== input.owner) throw new Notice('Копирование отменено или ключ недоступен.');
      if (input.replace) {
        const { id, name } = input.replace;
        const current = rows.providers.parse(await authorized(`/providers/${id}`));
        if (owner !== input.owner || current.id !== id || current.service !== service || current.name !== name)
          throw new Notice('Копия изменилась. Обнови список и выбери запись заново.');
        await authorized(`/providers/${id}`, { name, service, key }, 'PATCH');
        return {};
      }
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
      const source = sync;
      return transfer(input.localId ?? input.syncKey, 'pull', async report => {
        const last = input.localId && source.tracked[input.localId];
        if (input.localId && (!last || source.blocked(input.localId))) throw new Notice('Локальная история не отправлена. Проверь очередь или сравни копии.');
        const prefix = input.localId && workspace.pullPrefix ? await workspace.pullPrefix(input.localId) : [];
        const hash = createHash('sha256');
        for (const t of prefix) {
          for (const field of [t.runId, t.prompt, t.answer]) hash.update(`${field.length}:`).update(field);
        }
        const digest = hash.digest('hex');
        const query = prefix.length ? `?offset=${prefix.length}&digest=${digest}` : '';
        if (owner !== input.owner || sync !== source) throw new Notice('Аккаунт изменился.');
        const response = await authorized(`/sessions/${input.id}/snapshot${query}`);
        let data: unknown = response;
        // Old servers and mismatched prefixes return an ordinary full snapshot.
        if (response && typeof response === 'object' && 'prefix' in response) {
          const delta = z.object({
            digest: z.literal(digest), prefix: z.array(z.object({ runId: z.uuid(),
              attachments: z.unknown(), journal: z.unknown() }).passthrough()).length(prefix.length),
            turns: z.array(z.unknown()),
          }).parse(response);
          const restored = delta.prefix.map((meta, i) => {
            if (meta.runId !== prefix[i].runId) throw new Notice('Обнови список чатов.');
            return { ...meta, ...prefix[i], attachments: meta.attachments ?? undefined, journal: meta.journal ?? undefined };
          });
          data = { ...response, turns: [...restored, ...delta.turns] };
        }
        const copy = snapshot.parse(data);
        if (copy.syncKey !== input.syncKey || owner !== input.owner) throw new Notice('Обнови список чатов.');
        if (copy.turns.at(-1)?.outcome === 'pending') throw new Notice('Ответ ещё не получен. Открой чат позднее.');
        report(0.7);
        const imported = await workspace.importChat(copy, { localId: input.localId, last, revision: input.revision, projectId: input.projectId }, input.owner).catch(() => {
          throw new Notice('Не удалось объединить истории. Проверь локальный чат или открой отдельную копию через «Сравнить с облаком».');
        });
        source.track(imported.id, copy);
        return { imported };
      });
    }
    if (input.op === 'expenses') {
      if (!user || owner !== input.owner) throw new Notice('Проверь аккаунт.');
      const { provider, currency, entries, dateFrom, dateTo, offset } = input;
      if (entries) {
        await authorized('/expenses', { provider, currency, entries }, 'POST');
        return { expenses: [] };
      }
      const query = new URLSearchParams({ provider, currency, dateFrom, dateTo, offset: String(offset) });
      const rows = await authorized(`/expenses?${query}`);
      if (owner !== input.owner) throw new Notice('Проверь аккаунт.');
      return { expenses: expenseRows.parse(rows) };
    }
    if (input.op === 'media-quota') {
      if (!user || owner !== input.owner) throw new Notice('Проверь аккаунт.');
      return { mediaQuota: mediaQuotaSchema.parse(await authorized('/media/quota')) };
    }
    if (input.op === 'media-list') {
      if (!user || owner !== input.owner) throw new Notice('Проверь аккаунт.');
      const page = await authorized(`/media?offset=${input.offset}&limit=${pageSize}`);
      const [items, quota] = await Promise.all([
        Promise.resolve(mediaItemSchema.array().parse(page)),
        authorized('/media/quota').then(q => mediaQuotaSchema.parse(q)),
      ]);
      return { mediaItems: items, mediaQuota: quota };
    }
    if (input.op === 'media-delete') {
      if (!user || owner !== input.owner) throw new Notice('Проверь аккаунт.');
      await authorized(`/media/${input.id}`, undefined, 'DELETE');
      const quota = mediaQuotaSchema.parse(await authorized('/media/quota'));
      return { mediaQuota: quota };
    }
    if (input.op === 'media-download') {
      if (!workspace?.hydrateAttachment || !user || owner !== input.owner) throw new Notice('Проверь аккаунт.');
      const local = await workspace.exportChat(input.sessionId).catch(() => { throw new Notice('Чат не найден.'); });
      const turn = local.turns.find(t => t.runId === input.runId);
      const placeholder = turn?.localAttachments?.find(a => a.mediaId === input.mediaId);
      if (local.cacheOwner && local.cacheOwner !== owner) throw new Notice('Другой аккаунт.');
      if (placeholder?.type !== 'cloud') throw new Notice('Вложение не найдено в сообщении.');
      const response = await authorizedRaw(`/media/${input.mediaId}`, 'GET');
      const bytes = Buffer.from(await response.arrayBuffer());
      const sha256 = createHash('sha256').update(bytes).digest('hex').toUpperCase();
      if (placeholder.size !== bytes.length || placeholder.sha256 !== sha256)
        throw new Notice('Контрольная сумма файла не совпала. Загрузка отменена.');
      const decoded = decodeAttachment(placeholder.name, bytes, b => Buffer.from(b).toString('base64'));
      const hydrated: Attachment = { ...decoded, mediaOwner: owner, mediaId: input.mediaId, size: bytes.length, sha256 };
      const imported = await workspace.hydrateAttachment(input.sessionId, input.runId, input.mediaId, hydrated);
      return { imported };
    }
    if (input.op === 'replace-cloud') {
      if (!workspace || owner !== input.owner) throw new Notice('Аккаунт изменился.');
      const local = await workspace.exportChat(input.id, input.updatedAt).catch(() => { throw new Notice('Локальная история изменилась. Сравни версии заново.'); });
      if (local.syncKey !== input.syncKey || local.skipped || local.turns.some(t => t.outcome === 'pending'))
        throw new Notice('Нельзя заменить историю. Дождись окончания ответа и сравни версии заново.');
      try {
        const media = await upload(local, input.id, input.revision);
        return { uploaded: local.turns.length, ...media };
      } catch (error) {
        if (error instanceof HttpError && error.status === 409) throw new Notice('Версия изменилась или вложения недоступны. Открой сравнение заново.');
        throw error;
      }
    }
    if (input.op === 'upload' || input.op === 'download') {
      if (!workspace) throw new Notice('История недоступна.');
      if (input.op === 'download') {
        const copy = snapshot.safeParse(await authorized(`/sessions/${input.id}/snapshot`));
        if (!copy.success) throw new Notice('Сервер вернул неподдерживаемый формат чата.');
        if (copy.data.turns.at(-1)?.outcome === 'pending') throw new Notice('Ответ ещё не получен. Открой чат позднее.');
        const imported = await workspace.importChat(copy.data, undefined, owner).catch(() => { throw new Notice('Не удалось записать чат на диск.'); });
        sync?.track(imported.id, copy.data);
        return { imported };
      }
      const local = await workspace.exportChat(input.id).catch(() => { throw new Notice('Не удалось прочитать чат.'); });
      if (local.turns.at(-1)?.outcome === 'pending') throw new Notice('Дождись окончания генерации.');
      const mediaResult = await upload(local, input.id);
      return { uploaded: local.turns.length, skipped: local.skipped, ...mediaResult };
    }
    if (input.op === 'profile') {
      if (!input.body) {
        const profile = fields.parse(await authorized('/profile'));
        return { profile, organization: applyProfile(profile) };
      }
      const body = { ...input.body, name: input.body.name.trim() };
      await authorized('/profile', body, 'PUT');
      const organization = applyProfile(body, input.organization);
      if (user) user = { ...user, name: body.name };
      return { profile: body, organization };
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

  async function transfer<T>(id: string, direction: 'upload' | 'pull', task: (report: (fraction: number) => void) => Promise<T>) {
    const account = owner;
    function report(progress: number | 'error' | 'done') {
      if (account && owner === account) {
        try { onTransfer?.({ owner: account, id, direction, progress }); }
        catch { /* A closing window must not interrupt a transfer. */ }
      }
    }
    report(0.12);
    try {
      const result = await task(report);
      report('done');
      return result;
    } catch (error) {
      report('error');
      throw error;
    }
  }

  let mediaProgress: AccountState['mediaProgress'];
  async function upload(local: Awaited<ReturnType<WorkspaceStore['exportChat']>>, sessionId: string, revision?: string) {
    try {
      return await transfer(sessionId, 'upload', async report => {
        return sendChat(local, sessionId, report, revision);
      });
    }
    finally { mediaProgress = undefined; }
  }

  async function sendChat(local: Awaited<ReturnType<WorkspaceStore['exportChat']>>, sessionId: string, report: (fraction: number) => void, revision?: string) {
    if (local.cacheOwner && local.cacheOwner !== owner) throw new Notice('Другой аккаунт.');
    if (removedChats.has(`${owner}:${local.syncKey}`)) throw new Notice('Эта копия удалена из аккаунта. История останется на устройстве.');
    const files = local.turns.flatMap(t => t.localAttachments ?? []);
    const needsUpload = (file: Attachment) => file.type !== 'cloud' && mediaAllowed(file) && !(file.mediaOwner === owner && file.mediaId);
    const total = files.filter(needsUpload).length;
    let current = 0;
    const assignments: { mediaOwner: string; runId: string; index: number; mediaId: string; size: number; sha256: string }[] = [];
    let uploadedMedia = 0;


    const preparedTurns = [];
    for (const turn of local.turns) {
      const attachmentIds: string[] = [];
      for (const [index, file] of (turn.localAttachments ?? []).entries()) {
        if (!owner || file.type === 'cloud' || !needsUpload(file)) continue;
        mediaProgress = { current: ++current, total };
        const bytes = attachmentBytes(file);
        const sha256 = createHash('sha256').update(bytes).digest('hex').toUpperCase();
        // Stable across retries, including a lost response before the local save.
        const hex = createHash('sha256').update(JSON.stringify([owner, local.syncKey, turn.runId, index, sha256])).digest('hex');
        const mediaId = `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20,32)}`;
        try {
          if (bytes.length > 32 * 1024 * 1024) throw new HttpError(413);
          if (attachmentIds.length >= 20) throw new Notice('До 20 файлов на сообщение.');
          const response = await authorizedRaw(`/media/${mediaId}?name=${encodeURIComponent(file.name)}`, 'PUT', bytes);
          const saved = mediaItemSchema.parse(await response.json());
          if (saved.id !== mediaId || saved.sha256 !== sha256 || saved.size !== bytes.length) throw new Notice('Ошибка проверки файла.');
          assignments.push({ mediaOwner: owner, runId: turn.runId, index, mediaId, size: bytes.length, sha256 });
          attachmentIds.push(mediaId);
          uploadedMedia++;
          report(0.12 + 0.58 * current / (total + 1));
        } catch (error) {
          if (!(error instanceof HttpError) || ![400,409,413,507].includes(error.status)) throw error;
          const why = error.status === 413 ? 'лимит файла 32 МиБ' : error.status === 507 ? 'заполнена квота' : `HTTP ${error.status}`;
          throw new Notice(`Не сохранено: ${file.name} (${why}). Повтори сохранение чата.`);
        }
      }
      preparedTurns.push({
        ...(mediaConsent.journal && turn.journal ? { journal: turn.journal } : {}),
        runId: turn.runId,
        prompt: turn.prompt,
        ...(!turn.prompt.trim() && { attachmentOnly: true }),
        outcome: turn.outcome, answer: turn.answer,
        ...(turn.modelId !== undefined ? { modelId: turn.modelId } : {}),
        providerId: turn.providerId,
        ...(attachmentIds.length ? { attachmentIds } : {}),
      });
    }

    if (!preparedTurns.length) throw new Notice('Нет сообщений для отправки.');
    const body = { title: local.title, turns: preparedTurns };
    if (local.title.trim().length < 1 || local.title.length > 120 || preparedTurns.length > 2000 ||
        preparedTurns.some(t => t.prompt.length > 524288 || t.answer.length > 524288 || (!t.outcome && !t.answer.trim())))
      throw new Notice('Проверь формат и размер истории: до 2000 пар, до 524288 символов на сообщение.');
    const bytes = Buffer.byteLength(JSON.stringify(body));
    if (bytes > 8388608) throw new Notice('Текст чата превышает 8 МиБ.');
    const path = `/sessions/sync/${local.syncKey}`;
    // Newly assigned attachment IDs disappear from later exports. Check them separately
    // so enabling media for old turns always forces a full, prefix-checked upload.
    const digest = (end: number) => createHash('sha256').update(JSON.stringify([
      local.syncKey, body.turns.slice(0, end).map(({ attachmentIds: _, ...turn }) => turn),
    ])).digest('hex');
    const saved = sync?.checkpoint(sessionId);
    const reusable = saved && saved.offset < preparedTurns.length && saved.digest === digest(saved.offset)
      && !preparedTurns.slice(0, saved.offset).some(t => t.attachmentIds);
    const checkpoint = (stamp: unknown, offset: number) =>
      typeof stamp === 'string' && /^[1-9]\d{0,18}$/.test(stamp) ? { revision: stamp, offset, digest: digest(offset) } : undefined;
    const target = 256 * 1024;
    let stamp: unknown;
    let complete = false;
    if (!revision && sync && (reusable || bytes > target)) {
      const sizes = preparedTurns.map(t => Buffer.byteLength(JSON.stringify(t)) + 1);
      let start = reusable ? saved.offset : 0;
      let basis = reusable ? saved.revision : '0';
      const totalBytes = sizes.slice(start).reduce((a, b) => a + b, 0);
      let sent = 0;
      try {
        while (start < preparedTurns.length) {
          let end = start + 1;
          let size = sizes[start];
          while (end < sizes.length && size + sizes[end] <= target) size += sizes[end++];
          const part = { title: local.title, turns: preparedTurns.slice(start, end) };
          stamp = await authorized(`${path}/delta/${basis}/${start}`, part, 'PUT');
          sent += size;
          report(0.7 + 0.25 * sent / totalBytes);
          if (end === preparedTurns.length) { complete = true; break; }
          const cursor = checkpoint(stamp, end);
          if (!cursor) break;
          sync.track(sessionId, local, true, cursor);
          basis = cursor.revision;
          start = end;
        }
      } catch (error) {
        // Old API, lost acknowledgement or a concurrent writer: reconcile via the
        // normal full PUT. It verifies every pair and never replaces another branch.
        if (!(error instanceof HttpError) || ![404, 405, 409].includes(error.status)) throw error;
      }
    }
    if (!complete) {
      report(0.7);
      stamp = await authorized(path + (revision ? `/replace/${revision}` : ''), body, 'PUT');
      report(0.95);
    }
    if (assignments.length) await workspace?.recordAttachmentIds?.(sessionId, assignments);
    const offset = preparedTurns.length - Number(preparedTurns.at(-1)?.outcome === 'pending');
    sync?.track(sessionId, local, false, checkpoint(stamp, offset));
    return uploadedMedia ? { uploadedMedia } : {};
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

  function enqueueSync(source: ChatSync | undefined, id: string, runId?: string, epoch = source?.epoch) {
    queue = queue.then(async () => {
      if (!source?.enabled || source !== sync || source.epoch !== epoch || !workspace || !existsSync(file)) return;
      // A manual upload or newer turn can complete while a retry waits in the account queue.
      if (!runId && !source.pending.includes(id)) return;
      const local = await workspace.exportChat(id).catch(error => {
        if (error instanceof MissingSessionError) {
          if (!runId) source.stop(id);
        } else {
          source.deferRetry(id);
          syncError = 'Не удалось прочитать локальный чат. Проверь синхронизацию.';
        }
        return undefined;
      });
      if (!local) return;
      if (!source.accepts(id, local, runId)) {
        if (!runId) source.pauseRetry(id);
        return;
      }
      source.track(id, local, true);
      try {
        await upload(local, id);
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
      memory: owner ? { filter, promptEnabled, smart, enabled: memoryEnabled, error: memoryError } : undefined,
      mediaConsent: owner ? { ...mediaConsent } : undefined,
      sync: sync && owner ? { owner, enabled: sync.enabled, pending: sync.pending.length, error: sync.error, issues: sync.issues, tracked: sync.tracked } : undefined };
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
      } else if (parsed.data.action === 'fact-filter') {
        if (!owner || owner !== parsed.data.owner) return state('Аккаунт изменился.');
        try {
          writeFileSync(filterFile() + '.tmp', JSON.stringify(parsed.data), { mode: 0o600 });
          renameSync(filterFile() + '.tmp', filterFile());
        } catch { return state('Не удалось сохранить фильтр памяти.'); }
        filter = { selective: parsed.data.selective, pins: parsed.data.pins };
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
      } else if (parsed.data.action === 'media-consent') {
        if (!owner || owner !== parsed.data.owner) return state('Аккаунт изменился.');
        try {
          writeFileSync(mediaConsentFile() + '.tmp', JSON.stringify(parsed.data.consent), { mode: 0o600 });
          renameSync(mediaConsentFile() + '.tmp', mediaConsentFile());
        } catch { return state('Не удалось сохранить настройки синхронизации вложений.'); }
        mediaConsent = { ...parsed.data.consent };
        return state();
      } else if (parsed.data.action === 'batch-upload') {
        const { id, last } = parsed.data;
        if (!workspace || !sync || parsed.data.owner !== owner) return state('Аккаунт изменился. Проверь профиль.');
        const local = await workspace.exportChat(id).catch(() => undefined);
        if (!local || local.turns.at(-1)?.runId !== last) return { ...state(), batchResult: 'changed' };
        try {
          await upload(local, id);
        } catch (error) {
          if (error instanceof HttpError && error.status === 409) return { ...state(), batchResult: 'conflict' };
          if (error instanceof Notice || (error instanceof HttpError && [400, 413].includes(error.status)))
            return { ...state(error instanceof Notice ? error.message : undefined), batchResult: 'invalid' };
          throw error;
        }
        return { ...state(), batchResult: 'saved' };
      } else if (parsed.data.action === 'auto-sync') {
        if (!sync) return state('Сначала открой профиль.');
        sync.toggle(parsed.data.enabled);
        syncError = undefined;
        return state();
      } else if (parsed.data.action === 'appearance') {
        if (!user || parsed.data.owner !== owner) return state('Аккаунт изменился.');
        const { value } = parsed.data;
        if (value) {
          await authorized('/appearance', value, 'PUT');
          return { ...state(), appearance: value };
        }
        const result = await authorized('/appearance');
        return { ...state(), appearance: result === null ? null : cloudAppearance.parse(result) };
      } else if (parsed.data.action === 'wallpaper') {
        if (!user || parsed.data.owner !== owner) return state('Аккаунт изменился.');
        const path = '/media/wallpaper';
        const { jpeg } = parsed.data;
        if (jpeg === undefined) {
          const result = await authorized(path);
          return { ...state(), wallpaper: result === null ? null : wallpaper.parse(result.jpeg) };
        }
        if (jpeg === null) await authorized(path, undefined, 'DELETE');
        else await authorized(path, { jpeg }, 'PUT');
        return { ...state(), wallpaper: jpeg };
      } else if (parsed.data.action === 'avatar') {
        if (!user) return state('Сначала открой профиль.');
        const { pixels } = parsed.data;
        if (pixels) await authorized(avatarRoute, { pixels }, 'PUT');
        else await authorized(avatarRoute, undefined, 'DELETE');
        user = { ...user, pixels: pixels ?? undefined };
        return state();
      } else if (parsed.data.action === 'data') {
        if (parsed.data.owner && parsed.data.owner !== owner) return state('Аккаунт изменился.');
        try {
          const result = await data(parsed.data.request);
          return { ...state(), data: result };
        } catch (error) {
          if (parsed.data.request.op === 'upload' && error instanceof HttpError && error.status === 409)
            return { ...state('Истории разошлись. Сравни версии в меню чата.'), data: { conflict: true } };
          throw error;
        }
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
      loadFilter();
      mediaConsent = loadMediaConsent();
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
          case 503: return state('Amadeus API временно недоступен. Повтори попытку позже. Локальные функции доступны.');
          case 502: case 504: return state('Нет ответа от сервиса или формат ответа не поддерживается.');
          case 413: return state('Превышен размер запроса или файла.');
          case 507: return state('Заполнена квота хранилища вложений. Освободи место в настройках аккаунта.');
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
    if (mediaProgress && (input as {action?: string} | null)?.action === 'media-progress') {
      const req = command.safeParse(input);
      if (req.success && req.data.action === 'media-progress' && req.data.owner === owner)
        return Promise.resolve<AccountState>({ signedIn: true, mediaProgress });
    }
    if ((input as {action?: string} | null)?.action === 'media-progress') return Promise.resolve<AccountState>({ signedIn: false });
    const result = queue.then(() => execute(input)).catch(() => state('Ошибка локального хранилища.'));
    queue = result.then(() => {});
    return result;
  }
  function beginRun(id: string, runId: string) {
    const source = sync?.enabled ? sync : undefined;
    const epoch = source?.epoch;
    return () => enqueueSync(source, id, runId, epoch);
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
      kind: 'external', name: 'Amadeus Search', maxQueryLength,
      execute(query, signal, limit = 5) {
        const result = queue.then(async () => {
          signal.throwIfAborted();
          if (!current || current !== owner) return { error: 'Для поиска войди в свой аккаунт Amadeus.' };
          try {
            if (!query.trim() || query.length > maxQueryLength) return { error: 'Нужна фраза от 1 до 512 символов.' };
            const page = await authorized('/search', { query, limit }, 'POST', signal);
            const { results } = searchPage.parse(page);
            return { query, results: results.filter(hit => parseMessageLink(hit.url)).slice(0, limit) };
          } catch (error) {
            signal.throwIfAborted();
            if (error instanceof HttpError) return { error: searchErrors[error.status] ?? 'Ошибка сервера Amadeus Search.' };
            if (error instanceof Error && error.name === 'TimeoutError') return { error: searchErrors[504] };
            if (error instanceof z.ZodError || error instanceof SyntaxError) return { error: searchErrors[502] };
            return { error: 'Не удалось связаться с Amadeus Search.' };
          }
        });
        queue = result.then(() => {}, () => {});
        return result;
      },
    };
  }
  return Object.assign(call, { projectOwner: () => owner, beginRun, startSuggestion, search, prompt: (mode: string) => mode === 'chat' || mode === 'agent' ? prompt : '', factFilter: () => filter, memory: () => context });
}
