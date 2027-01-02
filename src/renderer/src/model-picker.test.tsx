import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ModelPicker } from './model-picker';

it('offers provider selection even without an active catalog and uses an accessible refresh icon', () => {
  const html = renderToStaticMarkup(<ModelPicker selectedId="" favorites={[]} onFavorite={() => {}}
    onSelect={() => {}} onCatalogChange={() => {}} disabled={false} selectProvider={async () => {}}
    providerError="" switching={false} revision={0} connections={[{
      id: 'local', slot: 'local-slot', name: 'LM Studio', baseURL: 'http://localhost:1234',
      fields: 'local', storage: 'none', manualModel: false, billing: false, activateOnSave: false,
    }]} />);
  expect(html).toContain('aria-label="Провайдер API"');
  expect(html).toContain('value="local-slot">LM Studio');
  expect(html).toContain('aria-label="Обновить модели"');
  expect(html).not.toContain('>Обновить модели<');
  expect(html).toContain('<svg');
  expect(html).not.toMatch(/class="model-trigger"[^>]*disabled/);
});
