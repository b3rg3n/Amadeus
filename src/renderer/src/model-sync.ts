type Models = { favorites: string[]; backgroundModel: string | null };
type Link = Models & { id: string; service: 'polza' | 'plusvibe'; preferencesVersion: string; paused?: boolean };
const key = (owner: string, local: string) => `model-sync.v1:${owner}:${local}`;
const running = new Set<string>();
const pending = new Map<string, Models>();
export const syncEvent = 'amadeus-model-sync';
export function modelLink(owner: string, local: string): Link | undefined {
  try { return JSON.parse(localStorage.getItem(key(owner, local)) ?? 'null') ?? undefined; }
  catch { return undefined; }
}
export function setModelLink(owner: string, local: string, link?: Link) {
  const k = key(owner, local);
  if (link) localStorage.setItem(k, JSON.stringify(link));
  else localStorage.removeItem(k);
  window.dispatchEvent(new Event(syncEvent));
}
export const uploading = (owner: string, local: string) => running.has(key(owner, local));
export function sameModels(a: Models, b: Models) {
  return a.backgroundModel === b.backgroundModel && JSON.stringify(a.favorites) === JSON.stringify(b.favorites);
}

// Only explicit local edits trigger uploads. Never export changes made under another account.
export async function uploadModels(owner: string | undefined, local: string, before: Models, next: Models) {
  if (!owner) return;
  const k = key(owner, local);
  let link = modelLink(owner, local);
  if (!link || link.paused) return;
  if (!sameModels(pending.get(k) ?? link, before)) {
    pending.delete(k);
    setModelLink(owner, local, { ...link, paused: true });
    return;
  }
  pending.set(k, next);
  if (running.has(k)) return;
  running.add(k);
  window.dispatchEvent(new Event(syncEvent));
  try {
    while (pending.has(k)) {
      const models = pending.get(k)!;
      const id: string = link.id;
      const service: Link['service'] = link.service;
      const preferencesVersion: string = link.preferencesVersion;
      const result = await window.amadeus.account({ action: 'data', owner, request: {
        op: 'model-preferences', verify: true, owner, id, service, preferencesVersion, ...models
      } });
      const current = modelLink(owner, local);
      if (!current || current.paused || current.id !== id || current.preferencesVersion !== preferencesVersion) return;
      const saved = result.data?.saved;
      if (result.sync?.owner !== owner || !saved || !('hasKey' in saved) || !saved.preferencesVersion) throw new Error();
      link = { id, service, ...models, preferencesVersion: saved.preferencesVersion };
      setModelLink(owner, local, link);
      window.dispatchEvent(new CustomEvent(syncEvent, { detail: { owner, saved } }));
      if (pending.get(k) === models) pending.delete(k);
    }
  } catch {
    if (modelLink(owner, local)?.id === link.id) setModelLink(owner, local, { ...link, paused: true });
  } finally {
    pending.delete(k);
    running.delete(k);
    window.dispatchEvent(new Event(syncEvent));
  }
}
