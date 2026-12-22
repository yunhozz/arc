function unsafeHostPath(): never {
  throw Object.assign(new Error('Unsafe destination component'), { code: 'ARC_UNSAFE_HOST_PATH' });
}

export function hostSepFor(platform: string): '/' | '\\' {
  return platform === 'win32' ? '\\' : '/';
}

export const hostSep = hostSepFor(process.platform);

export function assertHostComponent(name: string, platform: string = process.platform): string {
  if (!name || name === '.' || name === '..' || name.includes('/')) unsafeHostPath();
  if (platform === 'win32' && (
    /[<>:"\\|?*\x00-\x1f]/.test(name) ||
    /[. ]$/.test(name) ||
    /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i.test(name)
  )) unsafeHostPath();
  return name;
}

export function splitHostPath(absolute: string, platform: string = process.platform): { root: string; parts: string[] } {
  const sep = hostSepFor(platform);
  const normalized = platform === 'win32' ? absolute.replaceAll('/', sep) : absolute;
  if (platform === 'win32' ? !/^[a-z]:\\/i.test(normalized) : !normalized.startsWith('/')) unsafeHostPath();
  const root = platform === 'win32' ? normalized.slice(0, 3).toUpperCase() : '/';
  const parts = normalized.slice(root.length).split(sep).filter(Boolean);
  for (const part of parts) assertHostComponent(part, platform);
  return { root, parts };
}

export function joinHostPath(root: string, parts: readonly string[], platform: string = process.platform): string {
  return (platform === 'win32' ? root : '/') + parts.join(hostSepFor(platform));
}

export function isWithinHostPath(base: string, candidate: string, platform: string = process.platform): boolean {
  const parent = splitHostPath(base, platform);
  const child = splitHostPath(candidate, platform);
  return parent.root === child.root && parent.parts.every((part, index) => part === child.parts[index]);
}

export function isHostRoot(absolute: string, platform: string = process.platform): boolean {
  return splitHostPath(absolute, platform).parts.length === 0;
}
