import { expect, it, vi } from 'vitest';
import { ProjectConsent } from './project-consent';

it('запрашивает согласие отдельно для проекта, профиля и адреса; отказ не запоминается как разрешение', async () => {
  const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const consent = new ProjectConsent(confirm);
  const project = { id: 'a', name: 'A', path: 'C:/project' };
  const provider = { id: 'one', name: 'One', baseURL: 'https://example.test/v1' };
  expect(await consent.authorize(project, provider)).toBe(false);
  expect(await consent.authorize(project, provider)).toBe(true);
  expect(await consent.authorize(project, provider)).toBe(true);
  expect(await consent.authorize({ ...project, id: 'b' }, provider)).toBe(true);
  expect(await consent.authorize(project, { ...provider, id: 'two' })).toBe(true);
  expect(await consent.authorize(project, { ...provider, baseURL: 'https://other.test/v1' })).toBe(true);
  expect(confirm).toHaveBeenCalledTimes(5);
});
