export type SupportedImageFormat = 'jpeg' | 'png' | 'webp' | 'heic';

export type ImageFormat = SupportedImageFormat | 'pdf';

export type RiskLevel = 'high' | 'medium' | 'low';

export type ExposureCategory =
  | 'gps'
  | 'thumbnail'
  | 'serial'
  | 'device'
  | 'author'
  | 'timestamp'
  | 'software'
  | 'xmp-iptc'
  | 'comment'
  | 'icc-profile'
  | 'pdf-security'
  | 'pdf-structure';

export interface ExposureItem {
  readonly id: string;
  readonly category: ExposureCategory;
  readonly risk: RiskLevel;
  readonly labelVi: string;
  readonly valueText: string;
  readonly explanationVi: string;
}

export interface GpsLocationInfo {
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracyMeters: number;
  readonly accuracySource: 'exif' | 'estimated';
}

export interface InspectResult {
  readonly format: ImageFormat;
  readonly items: readonly ExposureItem[];
  readonly orientation: number;
  readonly hasEmbeddedThumbnail: boolean;
  readonly embeddedThumbnailBytes?: Uint8Array;
  readonly hasIccProfile: boolean;
  readonly gps?: GpsLocationInfo;
  readonly gpsFieldCount: number;
  readonly deviceFieldCount: number;
  readonly totalFieldCount: number;
  readonly rawMarkersFound: readonly string[];
  readonly pageCount?: number;
}

export interface CleanOptions {
  readonly stripIccProfile: boolean;
}

export type ReencodeReason =
  | 'none'
  | 'orientation-bake'
  | 'heic-convert'
  | 'redaction'
  | 'canvas-fallback';

export interface StripReport {
  readonly removedMarkers: readonly string[];
  readonly keptIccProfile: boolean;
  readonly reencoded: boolean;
  readonly reencodeReason: ReencodeReason;
  readonly redacted?: boolean;
}

export interface VerificationResult {
  readonly verified: boolean;
  readonly gpsFieldCount: number;
  readonly deviceFieldCount: number;
  readonly hasThumbnail: boolean;
  readonly remainingMarkers: readonly string[];
  readonly summaryVi: string;
}

export type CleanErrorCode =
  | 'UNSUPPORTED_FORMAT'
  | 'CORRUPT_HEADER'
  | 'FILE_TOO_LARGE'
  | 'PIXEL_DIMENSIONS_EXCEEDED'
  | 'CANVAS_UNAVAILABLE'
  | 'HEIC_DECODE_FAILED'
  | 'VERIFICATION_FAILED'
  | 'ENCRYPTED_PDF';

export interface CleanSuccess {
  readonly ok: true;
  readonly inputFormat: ImageFormat;
  readonly outputFormat: 'jpeg' | 'png' | 'webp' | 'pdf';
  readonly outputMime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  readonly data: Uint8Array;
  readonly randomName: string;
  readonly beforeInspect: InspectResult;
  readonly stripReport: StripReport;
  readonly verification: VerificationResult;
}

export interface CleanFailure {
  readonly ok: false;
  readonly code: CleanErrorCode;
  readonly detail: string;
}

export type CleanOutcome = CleanSuccess | CleanFailure;

export interface PixelRedactRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly mode: 'blackout' | 'pixelate';
}

export interface PixelEncodeAdapter {
  /**
   * Decodes image bytes, applies EXIF orientation rotation, and re-encodes as baseline JPEG.
   */
  bakeOrientationToJpeg(bytes: Uint8Array, orientation: number): Promise<Uint8Array>;
  /**
   * Encodes raw RGBA pixels to clean JPEG bytes.
   */
  encodeRgbaToJpeg(rgba: Uint8ClampedArray, width: number, height: number): Promise<Uint8Array>;
  /**
   * Fallback canvas re-encode for malformed containers when binary stripping fails.
   */
  reencodeFallback(bytes: Uint8Array, sourceMime: string): Promise<{ data: Uint8Array; mime: 'image/jpeg' | 'image/png' }>;
  /**
   * Decodes image bytes, permanently bakes blackout/pixelate redactions into pixels, and re-encodes.
   */
  redactImageToBuffer?(
    bytes: Uint8Array,
    sourceMime: string,
    regions: readonly PixelRedactRegion[],
    orientation?: number,
  ): Promise<{ data: Uint8Array; mime: 'image/jpeg' | 'image/png' }>;
}
