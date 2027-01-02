import * as tls from 'node:tls';
import { expect, it, vi } from 'vitest';
import { includeSystemRoots } from './system-roots';

it('adds OS roots without dropping existing roots or replacing them on failure', () => {
  const setDefaultCACertificates = vi.fn();
  const api = { ...tls, setDefaultCACertificates,
    getCACertificates: (kind?: string) => kind === 'system' ? ['shared', 'private'] : ['builtin', 'shared', 'extra'],
  };
  expect(includeSystemRoots(api)).toBe(true);
  expect(setDefaultCACertificates).toHaveBeenCalledWith(['builtin', 'shared', 'extra', 'private']);
  expect(includeSystemRoots({ ...api, getCACertificates: () => { throw new Error(); } })).toBe(false);
  expect(setDefaultCACertificates).toHaveBeenCalledTimes(1);
});
