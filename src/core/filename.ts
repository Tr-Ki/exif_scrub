/**
 * Generates a cryptographically random filename so original camera/event filenames never leak.
 */
export function createRandomFilename(extension: string, prefix = 'exif-scrub'): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const safeExt = extension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  const safePrefix = prefix.replace(/[^a-z0-9-_]/gi, '').toLowerCase() || 'exif-scrub';
  return `${safePrefix}-${hex}.${safeExt}`;
}
