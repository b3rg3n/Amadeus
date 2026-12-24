import { modelIdSchema } from '../../shared/compatible-provider';

const key = (providerId: string) => `amadeus.defaultModel.v1:${providerId}`;

export function readDefault(providerId: string, storage?: Pick<Storage, 'getItem'>) {
  if (!providerId) return '';
  try {
    const saved = (storage ?? localStorage).getItem(key(providerId));
    return modelIdSchema.safeParse(saved).data ?? '';
  } catch { return ''; }
}

export function writeDefault(providerId: string, id: string, storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage) {
  if (!providerId) throw new Error('Нет подключения');
  if (id) storage.setItem(key(providerId), modelIdSchema.parse(id));
  else storage.removeItem(key(providerId));
}

export function resolveModel(catalog: readonly { id: string }[], remembered: string | undefined,
  preferred: string, local: boolean, manual: boolean) {
  // An explicitly cleared manual input must stay empty while the user types.
  if (!catalog.length) return manual && !local ? remembered ?? preferred : '';
  if (remembered && catalog.some(model => model.id === remembered)) return remembered;
  if (local) return catalog[0].id;
  return catalog.some(model => model.id === preferred) ? preferred : '';
}
