import * as tls from 'node:tls';

// Call before the first Node fetch. Keep bundled and extra roots even when the OS store is empty.
export function includeSystemRoots(api = tls) {
  if (!api.getCACertificates || !api.setDefaultCACertificates) return false;
  try {
    const system = api.getCACertificates('system');
    if (!system.length) return false;
    const roots = new Set([...api.getCACertificates('default'), ...system]);
    api.setDefaultCACertificates([...roots]);
    return true;
  } catch {
    return false; // Older runtimes and unavailable stores retain Node defaults.
  }
}
