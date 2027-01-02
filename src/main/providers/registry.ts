import type { BillingAdapter } from './billing';
import type { GenerationAdapter } from './generation';
import { type ModelCatalogResult } from '../../shared/model-catalog';
import type { SearchStrategy } from './search';

export interface ProviderConnection {
  baseURL: string;
  key: string | null | undefined;
}

export interface AIProvider {
  readonly id: string;
  readonly generation?: GenerationAdapter;
  readonly local?: boolean;
  readonly generic?: boolean;
  readonly billing?: BillingAdapter;
  search(toolsConfirmed: boolean): SearchStrategy;
  connect(): Promise<ProviderConnection>;
  listModels(connection: ProviderConnection): Promise<ModelCatalogResult>;
}

export class ProviderRegistry {
  private readonly fixed = new Map<string, AIProvider>();
  private readonly catalogs = new Map<string, Promise<ModelCatalogResult>>();
  private readonly revisions = new Map<string, number>();
  private profileRevision = 0;

  private revision(id: string) {
    return this.fixed.has(id) ? this.revisions.get(id) ?? 0 : this.profileRevision;
  }

  constructor(providers: AIProvider[], private readonly currentProfile: (id: string) => Promise<AIProvider | undefined>) {
    for (const provider of providers) {
      if (this.fixed.has(provider.id)) throw new Error('Повторный ID провайдера');
      this.fixed.set(provider.id, provider);
    }
  }

  fixedProvider(id: string) { return this.fixed.get(id); }

  private async resolve(id: string) {
    const provider = this.fixed.get(id) ?? await this.currentProfile(id);
    if (!provider || provider.id !== id) throw new Error('Профиль API больше не доступен');
    return provider;
  }

  invalidate(id: string) {
    if (!this.fixed.has(id)) return this.invalidateProfile();
    this.revisions.set(id, this.revision(id) + 1);
    this.catalogs.delete(id);
  }

  invalidateProfile() {
    this.profileRevision++;
    for (const id of this.catalogs.keys()) if (!this.fixed.has(id)) this.catalogs.delete(id);
  }

  ensureCatalog(id: string) {
    return this.catalogs.get(id) ?? this.refresh(id);
  }

  refresh(id: string) {
    const catalog = this.resolve(id).then(async provider => provider.listModels(await provider.connect()));
    this.catalogs.set(id, catalog);
    void catalog.catch(() => {
      if (this.catalogs.get(id) === catalog) this.catalogs.delete(id);
    });
    return catalog;
  }

  async prepare(id: string, modelId: string) {
    const revision = this.revision(id);
    const pending = this.catalogs.get(id);
    const assertCurrent = () => {
      if (revision !== this.revision(id) || pending !== this.catalogs.get(id)) {
        throw new Error('Подключение или каталог моделей изменились. Повторите запрос.');
      }
    };
    const provider = await this.resolve(id);
    const connection = await provider.connect();
    assertCurrent();
    // Local models can be unloaded between opening the selector and sending a message.
    const catalog = provider.local ? await provider.listModels(connection) : await pending;
    assertCurrent();
    const model = catalog?.ok ? catalog.models.find(item => item.id === modelId) : undefined;
    if (provider.local && !model) {
      throw new Error('Модель не загружена в LM Studio. Обновите список моделей.');
    }
    // Reuse the original connection. Never substitute another model for an explicit choice.
    const backgroundModel = async (selected?: string) => {
      assertCurrent();
      if (!selected) return modelId;
      const available = provider.local ? await provider.listModels(connection) : catalog;
      assertCurrent();
      return available?.ok && available.models.some(item => item.id === selected) ? selected : undefined;
    };
    return { provider, connection, model, assertCurrent, backgroundModel };
  }
}
