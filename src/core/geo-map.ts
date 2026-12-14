export interface OfflineAtlasData {
  readonly source: string;
  readonly scale: number;
  readonly countries: readonly (readonly number[])[];
  readonly provinces: readonly (readonly number[])[];
}

export interface MapViewport {
  readonly centerLat: number;
  readonly centerLon: number;
  readonly zoom: number;
  readonly width: number;
  readonly height: number;
}

export interface AtlasSvgPaths {
  readonly countryPaths: readonly string[];
  readonly provincePaths: readonly string[];
  readonly pinX: number;
  readonly pinY: number;
  readonly accuracyRadiusPx: number;
}

export interface AccuracyComparison {
  readonly accuracyMeters: number;
  readonly source: 'exif' | 'estimated';
  readonly houseMultiple: number;
  readonly streetMultiple: number;
  readonly headingVi: string;
  readonly summaryVi: string;
}

export interface ScaleBarInfo {
  readonly widthPx: number;
  readonly label: string;
  readonly meters: number;
}

const MAX_MERCATOR_LAT = 85.05112878;
const EARTH_CIRCUMFERENCE_M = 40_075_016.686;
const TYPICAL_HOUSE_WIDTH_M = 12;
const TYPICAL_STREET_LENGTH_M = 150;

export function clampLatitude(lat: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

/**
 * Projects geographic coordinates into normalized Web Mercator [0..1] x [0..1].
 */
export function projectMercator(lat: number, lon: number): { readonly nx: number; readonly ny: number } {
  const clampedLat = clampLatitude(lat);
  const rad = (clampedLat * Math.PI) / 180;
  const nx = (lon + 180) / 360;
  const ny = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
  return {
    nx: Math.max(0, Math.min(1, nx)),
    ny: Math.max(0, Math.min(1, ny)),
  };
}

export function metersPerNormalizedUnit(lat: number): number {
  const rad = (clampLatitude(lat) * Math.PI) / 180;
  return Math.max(1, EARTH_CIRCUMFERENCE_M * Math.cos(rad));
}

export function decodeDeltaPolyline(flat: readonly number[], scale: number): Array<readonly [number, number]> {
  if (flat.length < 4 || scale <= 0) {
    return [];
  }
  const points: Array<readonly [number, number]> = [];
  let x = flat[0] ?? 0;
  let y = flat[1] ?? 0;
  points.push([x / scale, y / scale]);
  for (let i = 2; i + 1 < flat.length; i += 2) {
    x += flat[i] ?? 0;
    y += flat[i + 1] ?? 0;
    points.push([x / scale, y / scale]);
  }
  return points;
}

function projectPolylineToSvg(
  flat: readonly number[],
  scale: number,
  cx: number,
  cy: number,
  pxScale: number,
  halfW: number,
  halfH: number,
  width: number,
  height: number,
  closed: boolean,
): string | null {
  const pts = decodeDeltaPolyline(flat, scale);
  if (pts.length < 2) {
    return null;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const coords: string[] = [];

  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    if (!pt) continue;
    const { nx, ny } = projectMercator(pt[1], pt[0]);
    const sx = (nx - cx) * pxScale + halfW;
    const sy = (ny - cy) * pxScale + halfH;
    minX = Math.min(minX, sx);
    maxX = Math.max(maxX, sx);
    minY = Math.min(minY, sy);
    maxY = Math.max(maxY, sy);
    coords.push(`${i === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`);
  }

  const margin = 40;
  if (maxX < -margin || minX > width + margin || maxY < -margin || minY > height + margin) {
    return null;
  }
  return closed ? `${coords.join('')}Z` : coords.join('');
}

export function buildAtlasSvgPaths(
  atlas: OfflineAtlasData,
  viewport: MapViewport,
  gpsLat = viewport.centerLat,
  gpsLon = viewport.centerLon,
  accuracyMeters = 15,
): AtlasSvgPaths {
  const { width, height, zoom } = viewport;
  const pxScale = width * zoom;
  const halfW = width / 2;
  const halfH = height / 2;
  const center = projectMercator(viewport.centerLat, viewport.centerLon);

  const countryPaths: string[] = [];
  for (const ring of atlas.countries) {
    const d = projectPolylineToSvg(
      ring,
      atlas.scale,
      center.nx,
      center.ny,
      pxScale,
      halfW,
      halfH,
      width,
      height,
      true,
    );
    if (d) {
      countryPaths.push(d);
    }
  }

  const provincePaths: string[] = [];
  for (const line of atlas.provinces) {
    const d = projectPolylineToSvg(
      line,
      atlas.scale,
      center.nx,
      center.ny,
      pxScale,
      halfW,
      halfH,
      width,
      height,
      false,
    );
    if (d) {
      provincePaths.push(d);
    }
  }

  const pinProj = projectMercator(gpsLat, gpsLon);
  const pinX = (pinProj.nx - center.nx) * pxScale + halfW;
  const pinY = (pinProj.ny - center.ny) * pxScale + halfH;
  const accuracyRadiusPx = (accuracyMeters / metersPerNormalizedUnit(gpsLat)) * pxScale;

  return {
    countryPaths,
    provincePaths,
    pinX,
    pinY,
    accuracyRadiusPx,
  };
}

export function computeAccuracyComparison(
  accuracyMeters: number,
  source: 'exif' | 'estimated',
): AccuracyComparison {
  const safeMeters = Math.max(1, Math.round(accuracyMeters));
  const houseMultiple = safeMeters / TYPICAL_HOUSE_WIDTH_M;
  const streetMultiple = safeMeters / TYPICAL_STREET_LENGTH_M;
  const headingVi =
    source === 'exif'
      ? `Độ chính xác ghi trong EXIF: ±${safeMeters} m`
      : `Ước lượng ±${safeMeters} m (ảnh không ghi độ chính xác)`;

  const summaryPrefix =
    source === 'exif'
      ? `Bán kính sai số ±${safeMeters} m theo thẻ EXIF GPSHPositioningError trong ảnh.`
      : `Ước lượng ±${safeMeters} m (ảnh không ghi độ chính xác — dùng mức phổ biến của GPS điện thoại ngoài trời).`;

  let scaleText: string;
  if (safeMeters <= 35) {
    scaleText = `Khoảng ${houseMultiple.toFixed(1)}× bề ngang 1 căn nhà (~${TYPICAL_HOUSE_WIDTH_M} m) — đủ để khoanh vùng đúng căn nhà hoặc lô đất cụ thể.`;
  } else if (safeMeters <= 300) {
    scaleText = `Tương đương ~${streetMultiple.toFixed(1)}× chiều dài 1 con phố ngắn (~${TYPICAL_STREET_LENGTH_M} m) — đủ để xác định đúng tuyến đường hoặc cụm tòa nhà.`;
  } else {
    scaleText = `Tương đương ~${(safeMeters / TYPICAL_STREET_LENGTH_M).toFixed(1)}× chiều dài con phố — đủ để khoanh vùng cấp phường/xã hoặc khu vực làm việc.`;
  }

  return {
    accuracyMeters: safeMeters,
    source,
    houseMultiple,
    streetMultiple,
    headingVi,
    summaryVi: `${summaryPrefix} ${scaleText}`,
  };
}

const NICE_STEPS_M = [
  1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000,
  1_000_000, 2_000_000, 5_000_000,
] as const;

export function computeMapScaleBar(lat: number, zoom: number, widthPx: number): ScaleBarInfo {
  const pxScale = Math.max(1, widthPx * zoom);
  const metersPerPx = metersPerNormalizedUnit(lat) / pxScale;
  const targetMeters = 90 * metersPerPx;

  let bestMeters: number = NICE_STEPS_M[NICE_STEPS_M.length - 1] ?? 5_000_000;
  for (const candidate of NICE_STEPS_M) {
    if (candidate >= targetMeters * 0.65) {
      bestMeters = candidate;
      break;
    }
  }

  let barPx = bestMeters / metersPerPx;
  while (barPx > 160 && bestMeters > 1) {
    const prev = NICE_STEPS_M[NICE_STEPS_M.indexOf(bestMeters as (typeof NICE_STEPS_M)[number]) - 1];
    if (!prev) break;
    bestMeters = prev;
    barPx = bestMeters / metersPerPx;
  }

  const label = bestMeters >= 1000 ? `${bestMeters / 1000} km` : `${bestMeters} m`;
  return {
    widthPx: Math.max(40, Math.min(160, Math.round(barPx))),
    label,
    meters: bestMeters,
  };
}

/**
 * Generates an explicit user-triggered OpenStreetMap URL (no iframe, no tiles, no Google Maps).
 */
export function buildOpenStreetMapUrl(lat: number, lon: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return null;
  }
  const fLat = lat.toFixed(6);
  const fLon = lon.toFixed(6);
  return `https://www.openstreetmap.org/?mlat=${fLat}&mlon=${fLon}#map=17/${fLat}/${fLon}`;
}
