import { createSyntheticJpeg } from './generate-fixtures';

function encodeQrV1L(text: string): number[][] {
  const bytes = new TextEncoder().encode(text);
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) {
    pushBits(b, 8);
  }
  pushBits(0, 4);
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }
  const pad = [0xec, 0x11];
  for (let i = 0; bits.length < 19 * 8; i++) {
    pushBits(pad[i % 2] ?? 0xec, 8);
  }
  const data: number[] = [];
  for (let i = 0; i < 19; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) {
      v = (v << 1) | (bits[i * 8 + b] ?? 0);
    }
    data.push(v);
  }

  const exp = new Uint8Array(512);
  const log = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) {
    exp[i] = x;
    exp[i + 255] = x;
    log[x] = i;
    x <<= 1;
    if (x & 256) {
      x ^= 0x11d;
    }
  }
  const gfMul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : (exp[(log[a] ?? 0) + (log[b] ?? 0)] ?? 0));

  let poly: number[] = [1];
  for (let i = 0; i < 7; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] = (next[j] ?? 0) ^ (poly[j] ?? 0);
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(poly[j] ?? 0, exp[i] ?? 1);
    }
    poly = next;
  }

  const msg = [...data, ...new Array<number>(7).fill(0)];
  for (let i = 0; i < 19; i++) {
    const coef = msg[i] ?? 0;
    if (coef !== 0) {
      for (let j = 0; j < poly.length; j++) {
        msg[i + j] = (msg[i + j] ?? 0) ^ gfMul(poly[j] ?? 0, coef);
      }
    }
  }

  const allBytes = [...data, ...msg.slice(19)];
  const allBits: number[] = [];
  for (const b of allBytes) {
    for (let i = 7; i >= 0; i--) {
      allBits.push((b >> i) & 1);
    }
  }

  const N = 21;
  const mod: number[][] = Array.from({ length: N }, () => new Array<number>(N).fill(0));
  const func: boolean[][] = Array.from({ length: N }, () => new Array<boolean>(N).fill(false));
  const setFunc = (r: number, c: number, v: number) => {
    const row = mod[r];
    const fRow = func[r];
    if (row && fRow && c >= 0 && c < N) {
      row[c] = v;
      fRow[c] = true;
    }
  };

  const finder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= N || c < 0 || c >= N) {
          continue;
        }
        const on =
          dr >= 0 &&
          dr <= 6 &&
          dc >= 0 &&
          dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, on ? 1 : 0);
      }
    }
  };

  finder(0, 0);
  finder(0, 14);
  finder(14, 0);
  for (let i = 8; i <= 12; i++) {
    setFunc(6, i, i % 2 === 0 ? 1 : 0);
    setFunc(i, 6, i % 2 === 0 ? 1 : 0);
  }
  setFunc(13, 8, 1);

  const fmt = 0b111011111000100;
  const fCoords1: ReadonlyArray<readonly [number, number]> = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const fCoords2: ReadonlyArray<readonly [number, number]> = [
    [20, 8], [19, 8], [18, 8], [17, 8], [16, 8], [15, 8], [14, 8],
    [8, 13], [8, 14], [8, 15], [8, 16], [8, 17], [8, 18], [8, 19], [8, 20],
  ];
  for (let i = 0; i < 15; i++) {
    const bit = (fmt >> (14 - i)) & 1;
    const c1 = fCoords1[i];
    const c2 = fCoords2[i];
    if (c1) setFunc(c1[0], c1[1], bit);
    if (c2) setFunc(c2[0], c2[1], bit);
  }

  let bi = 0;
  let up = true;
  for (let col = N - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < N; i++) {
      const r = up ? N - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (!func[r]?.[c]) {
          let bit = bi < allBits.length ? (allBits[bi++] ?? 0) : 0;
          if ((r + c) % 2 === 0) bit ^= 1;
          const row = mod[r];
          if (row) row[c] = bit;
        }
      }
    }
    up = !up;
  }

  return mod;
}

export function createSyntheticQrRgba(text = 'EXIFSCRUB-QR-1'): {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
} {
  const mat = encodeQrV1L(text);
  const scale = 6;
  const pad = 24;
  const width = 21 * scale + pad * 2;
  const height = width;
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let r = 0; r < 21; r++) {
    for (let c = 0; c < 21; c++) {
      if (mat[r]?.[c] === 1) {
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const idx = ((pad + r * scale + dy) * width + (pad + c * scale + dx)) * 4;
            rgba[idx] = 0;
            rgba[idx + 1] = 0;
            rgba[idx + 2] = 0;
          }
        }
      }
    }
  }
  return { rgba, width, height };
}

export function createSyntheticJpegFixtureForQr(): Uint8Array {
  return createSyntheticJpeg({ orientation: 1, includeThumbnail: false });
}
