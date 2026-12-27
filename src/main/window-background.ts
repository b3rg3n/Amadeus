export function supportsSystemBackground(platform: NodeJS.Platform, version: string): boolean {
  // Windows 11 22H2 is build 22621; earlier builds lack the DWM material API.
  return platform === 'win32' && Number(version.split('.')[2]) >= 22621;
}

export function supportsMacVibrancy(platform: NodeJS.Platform): boolean {
  return platform === 'darwin';
}

export function getMacVibrancy(interfaceStyle: 'classic' | 'liquid-glass', available: boolean): 'popover' | null {
  return available && interfaceStyle === 'liquid-glass' ? 'popover' : null;
}
