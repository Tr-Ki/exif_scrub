import { describe, expect, it } from 'vitest';
import { createRandomFilename } from '../../src/core/filename';

describe('createRandomFilename', () => {
  it('generates a random hex filename with the requested extension and no original name leakage', () => {
    const first = createRandomFilename('jpg');
    const second = createRandomFilename('PNG');

    expect(first).toMatch(/^exif-scrub-[0-9a-f]{24}\.jpg$/);
    expect(second).toMatch(/^exif-scrub-[0-9a-f]{24}\.png$/);
    expect(first).not.toBe(second);
  });

  it('sanitizes unsafe characters in extension or prefix', () => {
    const safe = createRandomFilename('../jpg?evil', 'my/secret');
    expect(safe).toMatch(/^mysecret-[0-9a-f]{24}\.jpgevil$/);
  });
});
