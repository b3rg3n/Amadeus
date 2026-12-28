import { BillingSession } from './providers/billing';
import {
  CONNECTIONS_CHANNEL, SAVE_CONNECTION_CHANNEL, PROVIDER_MODELS_CHANNEL,
  SET_BILLING_PROVIDER_CHANNEL,
  REFRESH_BILLING_CHANNEL,
  BILLING_CHANNEL,
  LIST_BILLING_HISTORY_CHANNEL,
} from '../shared/amadeus';
import { generationsQuerySchema } from '../shared/generations';
import { connectionSettings } from './providers/connections';
import type { Handle } from './trusted-ipc';
import type { MainWindow } from './main-window';
import type { ProviderRuntime } from './provider-runtime';

export function registerProviderIpc(handle: Handle, main: MainWindow, runtime: ProviderRuntime) {
  const { canSendEvent, window: { webContents } } = main;
  const { plusVibe, polza, compatible, extras, openai, customFirst, providers } = runtime;
  const connections = connectionSettings(plusVibe, polza, compatible, id => {
    if (!id) return providers.invalidateProfile();
    providers.invalidate(id);
    keyChanged(id);
  }, extras, openai, customFirst);
  handle(CONNECTIONS_CHANNEL, () => {
    return connections.list();
  });
  handle(SAVE_CONNECTION_CHANNEL, (input: unknown) => {
    return connections.save(input);
  });
  handle(PROVIDER_MODELS_CHANNEL, (id: unknown) => {
    if (typeof id !== 'string' || !id || id.length > 128) throw new Error('Некорректный ID');
    return providers.refresh(id);
  });

  let billing: BillingSession | undefined;
  let revision = 0;
  function activate(id: string | null) {
    const provider = id === null ? undefined : providers.fixedProvider(id);
    if (id !== null && !provider) throw new Error('Unknown billing provider');
    billing?.close();
    billing = provider?.billing ? new BillingSession(provider.id, ++revision, provider.billing,
      async () => (await provider.connect()).key ?? undefined,
      update => { if (canSendEvent()) webContents.send(BILLING_CHANNEL, update); }) : undefined;
  }
  function keyChanged(id: string) {
    if (billing?.providerId !== id) return;
    activate(id);
    billing?.publish();
    void billing?.service.refresh();
  }
  handle(SET_BILLING_PROVIDER_CHANNEL, (id: unknown) => {
    if (id !== null && typeof id !== 'string') throw new Error('Invalid provider ID');
    if (billing?.providerId !== id) activate(id);
  });
  handle(LIST_BILLING_HISTORY_CHANNEL, (version: number, input: unknown) => {
    return billing?.history(version, generationsQuerySchema.parse(input)) ?? { ok: false, reason: 'unavailable' };
  });
  handle(REFRESH_BILLING_CHANNEL, (id: string) => {
    if (billing && id === billing.providerId) return billing.service.refresh();
  });

  return { get billing() { return billing; }, keyChanged, close: () => activate(null) };
}
