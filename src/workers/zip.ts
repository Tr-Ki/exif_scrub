import { zipSync } from 'fflate';
import { createRandomFilename } from '../core/filename';

export interface ZipEntryInput {
  readonly filename: string;
  readonly data: Uint8Array;
}

export interface BuiltZip {
  readonly filename: string;
  readonly data: Uint8Array;
}

/**
 * Packages cleaned image buffers into a single ZIP archive locally using fflate Store mode (level 0)
 * so already-compressed images are bundled immediately without CPU waste or quality changes.
 */
export function buildCleanedZip(entries: readonly ZipEntryInput[]): BuiltZip {
  const files: Record<string, Uint8Array> = {};
  for (const entry of entries) {
    files[entry.filename] = entry.data;
  }
  const zipped = zipSync(files, { level: 0 });
  return {
    filename: createRandomFilename('zip', 'exif-scrub-batch'),
    data: zipped,
  };
}
