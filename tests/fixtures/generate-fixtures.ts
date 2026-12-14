import { zlibSync } from 'fflate';

export interface SyntheticJpegOptions {
  orientation?: number;
  includeThumbnail?: boolean;
  includeIcc?: boolean;
  includeMpf?: boolean;
  includeXmp?: boolean;
  includeIptc?: boolean;
  includeCom?: boolean;
  includeApp11C2pa?: boolean;
  includeUnknownApp?: boolean;
  includeAdobeApp14?: boolean;
  includeJfifThumbnail?: boolean;
  includeTrailingJpegWithExif?: boolean;
  iccDescription?: string;
  gpsLatDeg?: number;
  gpsLonDeg?: number;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] ?? 0;
    const entry = CRC_TABLE[(crc ^ b) & 0xff] ?? 0;
    crc = (crc >>> 8) ^ entry;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) {
    total += p.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function asciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function makeJpegSegment(markerLowByte: number, payload: Uint8Array): Uint8Array {
  const segLen = payload.length + 2;
  const out = new Uint8Array(2 + segLen);
  out[0] = 0xff;
  out[1] = markerLowByte;
  out[2] = (segLen >>> 8) & 0xff;
  out[3] = segLen & 0xff;
  out.set(payload, 4);
  return out;
}

// Standard JPEG Annex K Luminance DC & AC tables
const STD_DC_LUM_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const STD_DC_LUM_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const STD_AC_LUM_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125];
const STD_AC_LUM_VALS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12,
  0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
  0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16,
  0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39,
  0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59,
  0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79,
  0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98,
  0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
  0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4,
  0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea,
  0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

function buildDqtSegment(): Uint8Array {
  const payload = new Uint8Array(65);
  payload[0] = 0; // 8-bit precision, table id 0
  payload.fill(8, 1);
  return makeJpegSegment(0xdb, payload);
}

function buildSof0GraySegment(width: number, height: number): Uint8Array {
  const payload = new Uint8Array([
    8, // precision
    (height >>> 8) & 0xff,
    height & 0xff,
    (width >>> 8) & 0xff,
    width & 0xff,
    1, // 1 component (grayscale)
    1, // component id
    0x11, // sampling 1x1
    0, // quant table 0
  ]);
  return makeJpegSegment(0xc0, payload);
}

function buildDhtGraySegment(): Uint8Array {
  const dcPayload = new Uint8Array([0x00, ...STD_DC_LUM_BITS, ...STD_DC_LUM_VALS]);
  const acPayload = new Uint8Array([0x10, ...STD_AC_LUM_BITS, ...STD_AC_LUM_VALS]);
  return concatBytes([makeJpegSegment(0xc4, dcPayload), makeJpegSegment(0xc4, acPayload)]);
}

function buildSosGraySegment(): Uint8Array {
  const payload = new Uint8Array([
    1, // 1 component
    1, // component id
    0x00, // DC table 0, AC table 0
    0x00, // Ss
    0x3f, // Se
    0x00, // Ah/Al
  ]);
  return makeJpegSegment(0xda, payload);
}

class JpegBitWriter {
  private readonly out: number[] = [];
  private acc = 0;
  private bitCount = 0;

  writeBits(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((value >>> i) & 1);
      this.bitCount += 1;
      if (this.bitCount === 8) {
        const byte = this.acc & 0xff;
        this.out.push(byte);
        if (byte === 0xff) {
          this.out.push(0x00); // JPEG byte stuffing
        }
        this.acc = 0;
        this.bitCount = 0;
      }
    }
  }

  flush(): Uint8Array {
    if (this.bitCount > 0) {
      const remaining = 8 - this.bitCount;
      this.writeBits((1 << remaining) - 1, remaining);
    }
    return new Uint8Array(this.out);
  }
}

/**
 * Builds a minimal valid baseline grayscale JPEG of size (8*blocksX) x (8*blocksY).
 * Block 0 has a bright DC delta (+8), subsequent blocks return to dark so rotation is visible.
 */
export function buildBaselineGrayJpegBody(blocksX = 2, blocksY = 1): {
  header: Uint8Array;
  scanData: Uint8Array;
} {
  const width = blocksX * 8;
  const height = blocksY * 8;
  const app0 = makeJpegSegment(
    0xe0,
    new Uint8Array([0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]),
  );

  const header = concatBytes([
    app0,
    buildDqtSegment(),
    buildSof0GraySegment(width, height),
    buildDhtGraySegment(),
    buildSosGraySegment(),
  ]);

  const bw = new JpegBitWriter();
  const totalBlocks = blocksX * blocksY;
  for (let i = 0; i < totalBlocks; i++) {
    if (i === 0) {
      // DC diff = +8 -> cat 4 (101) + 1000
      bw.writeBits(0b101, 3);
      bw.writeBits(0b1000, 4);
    } else if (i === 1) {
      // DC diff = -8 -> cat 4 (101) + 0111
      bw.writeBits(0b101, 3);
      bw.writeBits(0b0111, 4);
    } else {
      // DC diff = 0 -> cat 0 (00)
      bw.writeBits(0b00, 2);
    }
    // AC EOB (0x00) = 1010 (4 bits)
    bw.writeBits(0b1010, 4);
  }

  return { header, scanData: bw.flush() };
}

export function buildMinimalJpegThumbnail(): Uint8Array {
  const { header, scanData } = buildBaselineGrayJpegBody(1, 1);
  return concatBytes([new Uint8Array([0xff, 0xd8]), header, scanData, new Uint8Array([0xff, 0xd9])]);
}

interface TiffEntrySpec {
  tag: number;
  type: number; // 1=BYTE, 2=ASCII, 3=SHORT, 4=LONG, 5=RATIONAL
  count: number;
  inlineOrData: Uint8Array;
}

class LittleEndianTiffBuilder {
  private readonly buf: number[] = [
    0x49, 0x49, // 'II' little-endian
    0x2a, 0x00, // TIFF magic 42
    0x08, 0x00, 0x00, 0x00, // offset to IFD0 = 8
  ];

  reserve(bytes: number): number {
    const start = this.buf.length;
    for (let i = 0; i < bytes; i++) {
      this.buf.push(0);
    }
    return start;
  }

  append(data: Uint8Array): number {
    const start = this.buf.length;
    for (let i = 0; i < data.length; i++) {
      this.buf.push(data[i] ?? 0);
    }
    if (data.length % 2 === 1) {
      this.buf.push(0);
    }
    return start;
  }

  writeU16(offset: number, value: number): void {
    this.buf[offset] = value & 0xff;
    this.buf[offset + 1] = (value >>> 8) & 0xff;
  }

  writeU32(offset: number, value: number): void {
    this.buf[offset] = value & 0xff;
    this.buf[offset + 1] = (value >>> 8) & 0xff;
    this.buf[offset + 2] = (value >>> 16) & 0xff;
    this.buf[offset + 3] = (value >>> 24) & 0xff;
  }

  writeIfd(atOffset: number, entries: TiffEntrySpec[], nextIfdOffset: number): void {
    const sorted = [...entries].sort((a, b) => a.tag - b.tag);
    this.writeU16(atOffset, sorted.length);
    let cursor = atOffset + 2;
    for (const entry of sorted) {
      this.writeU16(cursor, entry.tag);
      this.writeU16(cursor + 2, entry.type);
      this.writeU32(cursor + 4, entry.count);
      if (entry.inlineOrData.length <= 4) {
        for (let i = 0; i < 4; i++) {
          this.buf[cursor + 8 + i] = entry.inlineOrData[i] ?? 0;
        }
      } else {
        const dataOffset = this.append(entry.inlineOrData);
        this.writeU32(cursor + 8, dataOffset);
      }
      cursor += 12;
    }
    this.writeU32(cursor, nextIfdOffset);
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

function u16Bytes(v: number): Uint8Array {
  return new Uint8Array([v & 0xff, (v >>> 8) & 0xff, 0, 0]);
}

function u32Bytes(v: number): Uint8Array {
  return new Uint8Array([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]);
}

function rationalTripleBytes(deg: number): Uint8Array {
  const out = new Uint8Array(24);
  const view = new DataView(out.buffer);
  const absDeg = Math.abs(deg);
  const d = Math.floor(absDeg);
  const remMin = (absDeg - d) * 60;
  const m = Math.floor(remMin);
  const sScaled = Math.round((remMin - m) * 60 * 10_000);
  view.setUint32(0, d, true);
  view.setUint32(4, 1, true);
  view.setUint32(8, m, true);
  view.setUint32(12, 1, true);
  view.setUint32(16, sScaled, true);
  view.setUint32(20, 10_000, true);
  return out;
}

function cString(str: string): Uint8Array {
  return asciiBytes(`${str}\0`);
}

export function buildSyntheticExifTiff(options: SyntheticJpegOptions = {}): Uint8Array {
  const tiff = new LittleEndianTiffBuilder();
  const includeThumb = options.includeThumbnail ?? true;
  const orientation = options.orientation ?? 1;
  const lat = options.gpsLatDeg ?? 10.0;
  const lon = options.gpsLonDeg ?? 106.0;

  const ifd0Count = 8;
  const ifd0Offset = tiff.reserve(2 + ifd0Count * 12 + 4);
  const exifCount = 3;
  const exifIfdOffset = tiff.reserve(2 + exifCount * 12 + 4);
  const gpsCount = 5;
  const gpsIfdOffset = tiff.reserve(2 + gpsCount * 12 + 4);

  let ifd1Offset = 0;
  let thumbOffset = 0;
  let thumbBytes: Uint8Array = new Uint8Array(0);
  if (includeThumb) {
    thumbBytes = buildMinimalJpegThumbnail();
    ifd1Offset = tiff.reserve(2 + 3 * 12 + 4);
    thumbOffset = tiff.append(thumbBytes);
  }

  tiff.writeIfd(
    ifd0Offset,
    [
      { tag: 0x010f, type: 2, count: 13, inlineOrData: cString('TestCam Corp') },
      { tag: 0x0110, type: 2, count: 19, inlineOrData: cString('ExifScrub-Synth-X1') },
      { tag: 0x0112, type: 3, count: 1, inlineOrData: u16Bytes(orientation) },
      { tag: 0x0131, type: 2, count: 20, inlineOrData: cString('SyntheticEditor 1.0') },
      { tag: 0x0132, type: 2, count: 20, inlineOrData: cString('2026:01:15 10:30:00') },
      { tag: 0x013b, type: 2, count: 17, inlineOrData: cString('Synthetic Author') },
      { tag: 0x8769, type: 4, count: 1, inlineOrData: u32Bytes(exifIfdOffset) },
      { tag: 0x8825, type: 4, count: 1, inlineOrData: u32Bytes(gpsIfdOffset) },
    ],
    ifd1Offset,
  );

  tiff.writeIfd(
    exifIfdOffset,
    [
      { tag: 0x9003, type: 2, count: 20, inlineOrData: cString('2026:01:15 10:30:00') },
      { tag: 0x9004, type: 2, count: 20, inlineOrData: cString('2026:01:15 10:30:00') },
      { tag: 0xa431, type: 2, count: 18, inlineOrData: cString('SN-SYNTH-00012345') },
    ],
    0,
  );

  tiff.writeIfd(
    gpsIfdOffset,
    [
      { tag: 0x0000, type: 1, count: 4, inlineOrData: new Uint8Array([2, 3, 0, 0]) },
      { tag: 0x0001, type: 2, count: 2, inlineOrData: cString('N') },
      { tag: 0x0002, type: 5, count: 3, inlineOrData: rationalTripleBytes(lat) },
      { tag: 0x0003, type: 2, count: 2, inlineOrData: cString('E') },
      { tag: 0x0004, type: 5, count: 3, inlineOrData: rationalTripleBytes(lon) },
    ],
    0,
  );

  if (includeThumb) {
    tiff.writeIfd(
      ifd1Offset,
      [
        { tag: 0x0103, type: 3, count: 1, inlineOrData: u16Bytes(6) },
        { tag: 0x0201, type: 4, count: 1, inlineOrData: u32Bytes(thumbOffset) },
        { tag: 0x0202, type: 4, count: 1, inlineOrData: u32Bytes(thumbBytes.length) },
      ],
      0,
    );
  }

  return tiff.toUint8Array();
}

function buildMinimalIccProfile(description = 'sRGB IEC61966-2.1'): Uint8Array {
  // Minimal valid ICC v2 profile with 'desc' ASCII tag so standard profile verification can inspect it
  const descText = asciiBytes(`${description}\0`);
  const descTagLen = 12 + descText.length;
  const paddedTagLen = descTagLen + ((4 - (descTagLen % 4)) % 4);
  const tagOffset = 128 + 4 + 12; // header + tagCount + 1 tag entry
  const totalLen = tagOffset + paddedTagLen;
  const icc = new Uint8Array(totalLen);
  const view = new DataView(icc.buffer);
  view.setUint32(0, totalLen, false);
  icc.set(asciiBytes('RGB '), 16);
  icc.set(asciiBytes('XYZ '), 20);
  icc.set(asciiBytes('acsp'), 36);
  // Tag table: 1 tag ('desc')
  view.setUint32(128, 1, false);
  icc.set(asciiBytes('desc'), 132);
  view.setUint32(136, tagOffset, false);
  view.setUint32(140, descTagLen, false);
  // 'desc' type signature + reserved 0 + ASCII count + ASCII string
  icc.set(asciiBytes('desc'), tagOffset);
  view.setUint32(tagOffset + 4, 0, false);
  view.setUint32(tagOffset + 8, descText.length, false);
  icc.set(descText, tagOffset + 12);
  return icc;
}

export { buildMinimalIccProfile };

function buildXmpApp1Payload(): Uint8Array {
  const header = asciiBytes(['http', '://ns.adobe.com/xap/1.0/\0'].join(''));
  const xml = asciiBytes(
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="SyntheticXmpTool"><dc:creator><rdf:Seq><rdf:li>Synthetic XMP Author</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>',
  );
  return concatBytes([header, xml]);
}

function buildIptcApp13Payload(): Uint8Array {
  const header = asciiBytes('Photoshop 3.0\x008BIM');
  const tagId = new Uint8Array([0x04, 0x04, 0x00, 0x00]); // 0x0404 IPTC-NAA, empty name padded
  const creator = asciiBytes('Synthetic IPTC Creator');
  const dataset = new Uint8Array([0x1c, 0x02, 0x50, 0x00, creator.length, ...creator]);
  const size = dataset.length;
  const sizeBytes = new Uint8Array([(size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff]);
  const padded = size % 2 === 1 ? concatBytes([dataset, new Uint8Array([0])]) : dataset;
  return concatBytes([header, tagId, sizeBytes, padded]);
}

export function createSyntheticJpeg(options: SyntheticJpegOptions = {}): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array([0xff, 0xd8])];
  const { header, scanData } = buildBaselineGrayJpegBody(2, 1);

  if (options.includeJfifThumbnail) {
    // 14-byte JFIF header with Xthumb=2, Ythumb=2 followed by 12 RGB thumbnail bytes
    const jfifWithThumb = new Uint8Array(14 + 12);
    jfifWithThumb.set([0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 2, 2], 0);
    jfifWithThumb.fill(0x7f, 14);
    parts.push(makeJpegSegment(0xe0, jfifWithThumb));
  }

  const exifPayload = concatBytes([asciiBytes('Exif\0\0'), buildSyntheticExifTiff(options)]);
  parts.push(makeJpegSegment(0xe1, exifPayload));

  if (options.includeXmp ?? true) {
    parts.push(makeJpegSegment(0xe1, buildXmpApp1Payload()));
  }

  if (options.includeIptc ?? true) {
    parts.push(makeJpegSegment(0xed, buildIptcApp13Payload()));
  }

  if (options.includeIcc ?? true) {
    const iccHeader = asciiBytes('ICC_PROFILE\0');
    const iccMeta = new Uint8Array([1, 1]);
    parts.push(makeJpegSegment(0xe2, concatBytes([iccHeader, iccMeta, buildMinimalIccProfile(options.iccDescription)])));
  }

  if (options.includeMpf ?? true) {
    const mpfPayload = concatBytes([asciiBytes('MPF\0'), new Uint8Array([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00])]);
    parts.push(makeJpegSegment(0xe2, mpfPayload));
  }

  if (options.includeApp11C2pa) {
    // JUMBF / C2PA box inside APP11 (0xEB)
    const jumbfPayload = concatBytes([
      asciiBytes('JP'),
      new Uint8Array([0x00, 0x01, 0x00, 0x00, 0x00, 0x01]),
      asciiBytes('jumbc2paSyntheticC2paManifestSecret'),
    ]);
    parts.push(makeJpegSegment(0xeb, jumbfPayload));
  }

  if (options.includeUnknownApp) {
    parts.push(makeJpegSegment(0xe7, asciiBytes('APP7_VENDOR_SECRET')));
    parts.push(makeJpegSegment(0xec, asciiBytes('APP12_DUCKY_SECRET')));
    parts.push(makeJpegSegment(0xef, asciiBytes('APP15_PRIVATE_SECRET')));
  }

  if (options.includeAdobeApp14) {
    // Valid 12-byte Adobe Tech Note #5116 APP14 payload: 'Adobe' + ver(100) + flags0 + flags1 + ColorTransform(1)
    parts.push(
      makeJpegSegment(
        0xee,
        concatBytes([asciiBytes('Adobe'), new Uint8Array([0x00, 0x64, 0x00, 0x00, 0x00, 0x00, 0x01])]),
      ),
    );
  }

  if (options.includeCom ?? true) {
    parts.push(makeJpegSegment(0xfe, asciiBytes('Synthetic camera comment')));
  }

  parts.push(header, scanData, new Uint8Array([0xff, 0xd9]));

  if (options.includeTrailingJpegWithExif) {
    // Appended secondary JPEG (e.g. MPF sub-image / gain map) carrying its own EXIF GPS + thumbnail after EOI
    const secondary = createSyntheticJpeg({
      orientation: 1,
      includeThumbnail: true,
      includeIcc: false,
      includeMpf: false,
    });
    parts.push(secondary);
  }

  return concatBytes(parts);
}

/**
 * Creates a valid 20MB+ baseline JPEG with real EXIF GPS metadata for Worker performance tests.
 */
export function createLargeSyntheticJpeg(targetBytes = 20 * 1024 * 1024): Uint8Array {
  const largeBlocksX = 512;
  const largeBlocksY = 640;
  const largeTotalBlocks = largeBlocksX * largeBlocksY;

  // Pre-build a repeating chunk of blocks:
  // 1 block = 2 bits (DC 0) + 63 * 8 bits (AC 0x04 = 1011 1000) = 506 bits.
  // 4 blocks = 2024 bits = exactly 253 bytes.
  const fourBlocksWriter = new JpegBitWriter();
  for (let b = 0; b < 4; b++) {
    fourBlocksWriter.writeBits(0b00, 2); // DC diff 0
    for (let ac = 0; ac < 63; ac++) {
      fourBlocksWriter.writeBits(0b1011, 4); // AC val 0x04
      fourBlocksWriter.writeBits(0b1000, 4); // value +8
    }
  }
  const fourBlocksBytes = fourBlocksWriter.flush();
  const repeatCount = Math.max(Math.ceil(targetBytes / fourBlocksBytes.length), largeTotalBlocks / 4);
  const actualBlocks = Math.ceil(repeatCount) * 4;
  const finalBlocksY = Math.ceil(actualBlocks / largeBlocksX);
  const finalTotalRepeats = (largeBlocksX * finalBlocksY) / 4;

  const finalHeader = concatBytes([
    makeJpegSegment(
      0xe0,
      new Uint8Array([0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]),
    ),
    makeJpegSegment(0xe1, concatBytes([asciiBytes('Exif\0\0'), buildSyntheticExifTiff({ includeThumbnail: true })])),
    buildDqtSegment(),
    buildSof0GraySegment(largeBlocksX * 8, finalBlocksY * 8),
    buildDhtGraySegment(),
    buildSosGraySegment(),
  ]);

  const scanLen = finalTotalRepeats * fourBlocksBytes.length;
  const out = new Uint8Array(2 + finalHeader.length + scanLen + 2);
  out[0] = 0xff;
  out[1] = 0xd8;
  out.set(finalHeader, 2);
  let pos = 2 + finalHeader.length;
  for (let i = 0; i < finalTotalRepeats; i++) {
    out.set(fourBlocksBytes, pos);
    pos += fourBlocksBytes.length;
  }
  out[pos] = 0xff;
  out[pos + 1] = 0xd9;
  return out;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  const typeBytes = asciiBytes(type);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crcInput = out.subarray(4, 8 + data.length);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return out;
}

export function createSyntheticPng(
  options: {
    includeIcc?: boolean;
    iccDescription?: string;
    orientation?: number;
    includeUnknownAncillary?: boolean;
    includeTrailingBytes?: boolean;
  } = {},
): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, 16, false);
  ihdrView.setUint32(4, 8, false);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // RGB
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const chunks: Uint8Array[] = [
    sig,
    makePngChunk('IHDR', ihdrData),
    makePngChunk('sRGB', new Uint8Array([0])),
  ];

  if (options.includeIcc ?? true) {
    const iccData = concatBytes([
      asciiBytes('sRGB-Synth\0'),
      new Uint8Array([0]),
      zlibSync(buildMinimalIccProfile(options.iccDescription)),
    ]);
    chunks.push(makePngChunk('iCCP', iccData));
  }

  const exifData = buildSyntheticExifTiff({ includeThumbnail: false, orientation: options.orientation ?? 1 });
  chunks.push(makePngChunk('eXIf', exifData));
  chunks.push(makePngChunk('tEXt', asciiBytes('Author\0Synthetic Author')));
  chunks.push(makePngChunk('iTXt', asciiBytes('Comment\0\0\0\0\0Synthetic UTF8 Comment')));
  chunks.push(makePngChunk('zTXt', concatBytes([asciiBytes('Software\0'), new Uint8Array([0]), zlibSync(asciiBytes('SyntheticEditor'))])));
  chunks.push(makePngChunk('tIME', new Uint8Array([0x07, 0xea, 1, 15, 10, 30, 0])));

  if (options.includeUnknownAncillary) {
    chunks.push(makePngChunk('caBX', asciiBytes('SyntheticC2paPngPayload')));
    chunks.push(makePngChunk('prVt', asciiBytes('PrivateVendorTagSecret')));
    chunks.push(makePngChunk('iDOT', new Uint8Array([0, 0, 0, 2, 0, 0, 0, 1])));
  }

  // 8 scanlines of 16 RGB pixels
  const rawScanlines = new Uint8Array(8 * (1 + 16 * 3));
  for (let y = 0; y < 8; y++) {
    const rowStart = y * (1 + 48);
    rawScanlines[rowStart] = 0; // filter None
    for (let x = 0; x < 16; x++) {
      rawScanlines[rowStart + 1 + x * 3] = x < 8 ? 220 : 40;
      rawScanlines[rowStart + 1 + x * 3 + 1] = 120;
      rawScanlines[rowStart + 1 + x * 3 + 2] = 180;
    }
  }
  chunks.push(makePngChunk('IDAT', zlibSync(rawScanlines)));
  chunks.push(makePngChunk('IEND', new Uint8Array(0)));
  if (options.includeTrailingBytes) {
    chunks.push(asciiBytes('TRAILING_PNG_PAYLOAD_SECRET'));
  }
  return concatBytes(chunks);
}

export function createPngWithUnknownCriticalChunk(): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, 16, false);
  ihdrView.setUint32(4, 8, false);
  ihdrData[8] = 8;
  ihdrData[9] = 2;
  const rawScanlines = new Uint8Array(8 * (1 + 16 * 3));
  return concatBytes([
    sig,
    makePngChunk('IHDR', ihdrData),
    makePngChunk('CgBI', new Uint8Array([0x50, 0x00, 0x20, 0x02])),
    makePngChunk('IDAT', zlibSync(rawScanlines)),
    makePngChunk('IEND', new Uint8Array(0)),
  ]);
}

function makeRiffChunk(fourCC: string, data: Uint8Array): Uint8Array {
  const paddedLen = data.length + (data.length % 2);
  const out = new Uint8Array(8 + paddedLen);
  out.set(asciiBytes(fourCC), 0);
  const view = new DataView(out.buffer);
  view.setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

class LsbBitWriter {
  private readonly out: number[] = [];
  private acc = 0;
  private bitCount = 0;

  writeBits(value: number, length: number): void {
    for (let i = 0; i < length; i++) {
      this.acc |= ((value >>> i) & 1) << this.bitCount;
      this.bitCount += 1;
      if (this.bitCount === 8) {
        this.out.push(this.acc & 0xff);
        this.acc = 0;
        this.bitCount = 0;
      }
    }
  }

  flush(): Uint8Array {
    if (this.bitCount > 0) {
      this.out.push(this.acc & 0xff);
      this.acc = 0;
      this.bitCount = 0;
    }
    return new Uint8Array(this.out);
  }
}

function buildMinimalVp8l16x8Payload(): Uint8Array {
  const bw = new LsbBitWriter();
  bw.writeBits(0x2f, 8); // VP8L signature
  bw.writeBits(15, 14); // width - 1 = 15
  bw.writeBits(7, 14); // height - 1 = 7
  bw.writeBits(0, 1); // alpha_is_used = 0
  bw.writeBits(0, 3); // version = 0
  bw.writeBits(0, 1); // no transform
  bw.writeBits(0, 1); // no color cache
  bw.writeBits(0, 1); // no meta huffman

  // 5 single-symbol simple prefix code groups: Green, Red, Blue, Alpha, Distance
  const singleSymbols = [0x80, 0x40, 0xc0, 0xff, 0x00];
  for (const sym of singleSymbols) {
    bw.writeBits(1, 1); // is_simple = 1
    bw.writeBits(0, 1); // num_symbols - 1 = 0 (1 symbol)
    bw.writeBits(1, 1); // is_first_8bits = 1
    bw.writeBits(sym, 8);
  }
  return bw.flush();
}

export function createSyntheticWebp(
  options: {
    includeIcc?: boolean;
    iccDescription?: string;
    orientation?: number;
    includeUnknownChunk?: boolean;
    includeTrailingBytes?: boolean;
  } = {},
): Uint8Array {
  const includeIcc = options.includeIcc ?? true;
  const vp8xPayload = new Uint8Array(10);
  // Flags: bit 2 (0x04) XMP, bit 3 (0x08) EXIF, bit 5 (0x20) ICCP
  vp8xPayload[0] = 0x08 | 0x04 | (includeIcc ? 0x20 : 0x00);
  // width - 1 = 15 (3 bytes LE at offset 4)
  vp8xPayload[4] = 15;
  // height - 1 = 7 (3 bytes LE at offset 7)
  vp8xPayload[7] = 7;

  const chunks: Uint8Array[] = [makeRiffChunk('VP8X', vp8xPayload)];
  if (includeIcc) {
    chunks.push(makeRiffChunk('ICCP', buildMinimalIccProfile(options.iccDescription)));
  }
  chunks.push(makeRiffChunk('VP8L', buildMinimalVp8l16x8Payload()));
  chunks.push(makeRiffChunk('EXIF', buildSyntheticExifTiff({ includeThumbnail: false, orientation: options.orientation ?? 1 })));
  chunks.push(
    makeRiffChunk(
      'XMP ',
      asciiBytes(
        '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="SyntheticWebpTool"><dc:creator><rdf:Seq><rdf:li>Synthetic WebP Author</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>',
      ),
    ),
  );
  if (options.includeUnknownChunk) {
    chunks.push(makeRiffChunk('C2PA', asciiBytes('SyntheticC2paWebp')));
    chunks.push(makeRiffChunk('JUNK', asciiBytes('HiddenJunkChunk')));
  }

  const body = concatBytes(chunks);
  const riff = new Uint8Array(12 + body.length);
  riff.set(asciiBytes('RIFF'), 0);
  new DataView(riff.buffer).setUint32(4, 4 + body.length, true);
  riff.set(asciiBytes('WEBP'), 8);
  riff.set(body, 12);
  if (options.includeTrailingBytes) {
    return concatBytes([riff, asciiBytes('TRAILING_WEBP_SECRET')]);
  }
  return riff;
}

export function createSyntheticProgressiveJpegWithDriRst(): Uint8Array {
  const sof2 = makeJpegSegment(0xc2, new Uint8Array([8, 0, 8, 0, 16, 1, 1, 0x11, 0]));
  const dri = makeJpegSegment(0xdd, new Uint8Array([0x00, 0x01])); // restart interval = 1 MCU
  const { scanData } = buildBaselineGrayJpegBody(2, 1);
  const sos1 = makeJpegSegment(0xda, new Uint8Array([1, 1, 0x00, 0x00, 0x00, 0x00]));
  const sos2 = makeJpegSegment(0xda, new Uint8Array([1, 1, 0x00, 0x01, 0x3f, 0x00]));
  const exif = makeJpegSegment(0xe1, concatBytes([asciiBytes('Exif\0\0'), buildSyntheticExifTiff()]));
  const app11 = makeJpegSegment(0xeb, asciiBytes('JP\x00\x01jumbc2paSecret'));
  return concatBytes([
    new Uint8Array([0xff, 0xd8]),
    exif,
    app11,
    buildDqtSegment(),
    sof2,
    buildDhtGraySegment(),
    dri,
    sos1,
    scanData.subarray(0, 1),
    new Uint8Array([0xff, 0xd0]), // RST0 inside scan 1
    scanData.subarray(1),
    buildDhtGraySegment(),
    sos2,
    new Uint8Array([0x28, 0xaf]),
    new Uint8Array([0xff, 0xd9]),
  ]);
}

export function createSyntheticArithmeticJpeg(): Uint8Array {
  const sof9 = makeJpegSegment(0xc9, new Uint8Array([8, 0, 8, 0, 16, 1, 1, 0x11, 0]));
  const dac = makeJpegSegment(0xcc, new Uint8Array([0x00, 0x05, 0x10, 0x05]));
  const sos = buildSosGraySegment();
  const exif = makeJpegSegment(0xe1, concatBytes([asciiBytes('Exif\0\0'), buildSyntheticExifTiff()]));
  const app11 = makeJpegSegment(0xeb, asciiBytes('JP\x00\x01jumbc2paSecret'));
  return concatBytes([
    new Uint8Array([0xff, 0xd8]),
    exif,
    app11,
    buildDqtSegment(),
    sof9,
    dac,
    sos,
    new Uint8Array([0x12, 0xff, 0x01, 0x34, 0xff, 0x00, 0x56]), // includes TEM (FF 01) & stuffed byte (FF 00)
    new Uint8Array([0xff, 0xd9]),
  ]);
}

export function createAnimatedWebpWithSmuggledExif(): Uint8Array {
  const vp8xPayload = new Uint8Array(10);
  vp8xPayload[0] = 0x02; // animation bit
  vp8xPayload[4] = 15;
  vp8xPayload[7] = 7;
  const animPayload = new Uint8Array(6);
  const anmfHeader = new Uint8Array(16);
  anmfHeader[6] = 15;
  anmfHeader[9] = 7;
  const anmfPayload = concatBytes([
    anmfHeader,
    makeRiffChunk('VP8L', buildMinimalVp8l16x8Payload()),
    makeRiffChunk('EXIF', buildSyntheticExifTiff({ includeThumbnail: false })),
  ]);
  const body = concatBytes([
    makeRiffChunk('VP8X', vp8xPayload),
    makeRiffChunk('ANIM', animPayload),
    makeRiffChunk('ANMF', anmfPayload),
  ]);
  const riff = new Uint8Array(12 + body.length);
  riff.set(asciiBytes('RIFF'), 0);
  new DataView(riff.buffer).setUint32(4, 4 + body.length, true);
  riff.set(asciiBytes('WEBP'), 8);
  riff.set(body, 12);
  return riff;
}

export function createCorruptFixtures(): {
  empty: Uint8Array;
  fakeJpg: Uint8Array;
  truncatedJpeg: Uint8Array;
  truncatedPng: Uint8Array;
  jpegInvalidSegLen: Uint8Array;
  jpegOverflowSegLen: Uint8Array;
  jpegDuplicateSoiSmuggle: Uint8Array;
  jpegMissingSof: Uint8Array;
  pngInvalidChunkLen: Uint8Array;
  pngCorruptIhdr: Uint8Array;
  webpTruncatedRiff: Uint8Array;
  webpBadVp8xSize: Uint8Array;
} {
  const validPng = createSyntheticPng({ includeIcc: false });
  const badIhdrPng = new Uint8Array(validPng);
  badIhdrPng[11] = 14; // corrupt IHDR length != 13

  const badLenWebp = createSyntheticWebp({ includeIcc: false });
  new DataView(badLenWebp.buffer).setUint32(4, badLenWebp.length + 500, true);

  const badVp8x = createSyntheticWebp({ includeIcc: false });
  badVp8x[16] = 9; // VP8X size != 10

  return {
    empty: new Uint8Array(0),
    fakeJpg: asciiBytes('NOT_A_REAL_IMAGE_FILE'),
    truncatedJpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]),
    truncatedPng: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
    jpegInvalidSegLen: new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9, 0x00, 0x00]),
    jpegOverflowSegLen: new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 0x45, 0x78, 0x69, 0x66, 0xff, 0xd9]),
    jpegDuplicateSoiSmuggle: new Uint8Array([0xff, 0xd8, 0xff, 0xd8, 0x00, 0x08, 0x53, 0x45, 0x43, 0x52, 0x45, 0x54, 0xff, 0xd9]),
    jpegMissingSof: new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xff, 0xd9]),
    pngInvalidChunkLen: concatBytes([
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      new Uint8Array([0x00, 0x00, 0x99, 0x99, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01]),
    ]),
    pngCorruptIhdr: badIhdrPng,
    webpTruncatedRiff: badLenWebp,
    webpBadVp8xSize: badVp8x,
  };
}
