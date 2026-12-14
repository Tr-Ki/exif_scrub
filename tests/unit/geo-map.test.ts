import { describe, expect, it } from 'vitest';
import atlas from '../../src/data/natural-earth-atlas.json';
import {
  buildAtlasSvgPaths,
  buildOpenStreetMapUrl,
  computeAccuracyComparison,
  computeMapScaleBar,
  decodeDeltaPolyline,
  projectMercator,
} from '../../src/core/geo-map';

// Public landmark coordinates only (Hoan Kiem Lake, Hanoi & Notre-Dame Cathedral, HCMC)
const HOAN_KIEM = { lat: 21.028511, lon: 105.854165 } as const;
const HCMC_CENTER = { lat: 10.779784, lon: 106.699018 } as const;

describe('offline geo-map core utilities', () => {
  it('projects Web Mercator coordinates monotonically and clamps extreme latitudes', () => {
    const origin = projectMercator(0, 0);
    expect(origin.nx).toBeCloseTo(0.5, 6);
    expect(origin.ny).toBeCloseTo(0.5, 6);

    const hanoi = projectMercator(HOAN_KIEM.lat, HOAN_KIEM.lon);
    const hcmc = projectMercator(HCMC_CENTER.lat, HCMC_CENTER.lon);
    expect(hanoi.nx).toBeGreaterThan(0.5);
    expect(hanoi.ny).toBeLessThan(hcmc.ny); // Hanoi is further north (smaller Mercator Y)

    const northPole = projectMercator(89.9, 10);
    const southPole = projectMercator(-89.9, 10);
    expect(Number.isFinite(northPole.ny)).toBe(true);
    expect(Number.isFinite(southPole.ny)).toBe(true);
    expect(northPole.ny).toBeGreaterThanOrEqual(0);
    expect(southPole.ny).toBeLessThanOrEqual(1);
  });

  it('decodes delta-encoded polylines cleanly and builds SVG paths for Vietnam landmarks', () => {
    const pts = decodeDeltaPolyline([105000, 21000, 500, 250, -100, 50], 1000);
    expect(pts).toEqual([
      [105, 21],
      [105.5, 21.25],
      [105.4, 21.3],
    ]);

    const paths = buildAtlasSvgPaths(atlas, {
      centerLat: HOAN_KIEM.lat,
      centerLon: HOAN_KIEM.lon,
      zoom: 24,
      width: 600,
      height: 340,
    });

    expect(paths.countryPaths.length).toBeGreaterThan(0);
    expect(paths.provincePaths.length).toBeGreaterThan(0);
    expect(paths.pinX).toBeCloseTo(300, 1);
    expect(paths.pinY).toBeCloseTo(170, 1);
  });

  it('compares GPS accuracy radius against house (~12m) and street (~150m) scale in Vietnamese', () => {
    const houseScale = computeAccuracyComparison(10, 'exif');
    expect(houseScale.headingVi).toBe('Độ chính xác ghi trong EXIF: ±10 m');
    expect(houseScale.houseMultiple).toBeCloseTo(10 / 12, 2);
    expect(houseScale.streetMultiple).toBeCloseTo(10 / 150, 2);
    expect(houseScale.summaryVi).toMatch(/căn nhà/i);
    expect(houseScale.summaryVi).toMatch(/10 m/);

    const estimatedDefault = computeAccuracyComparison(15, 'estimated');
    expect(estimatedDefault.headingVi).toBe('Ước lượng ±15 m (ảnh không ghi độ chính xác)');
    expect(estimatedDefault.summaryVi).toMatch(/ảnh không ghi độ chính xác/i);

    const streetScale = computeAccuracyComparison(120, 'estimated');
    expect(streetScale.summaryVi).toMatch(/con phố/i);

    const wardScale = computeAccuracyComparison(800, 'exif');
    expect(wardScale.summaryVi).toMatch(/khu vực|phường/i);
  });

  it('computes clean metric scale bar labels within viewport pixel bounds', () => {
    const regional = computeMapScaleBar(HOAN_KIEM.lat, 24, 600);
    expect(regional.widthPx).toBeGreaterThanOrEqual(40);
    expect(regional.widthPx).toBeLessThanOrEqual(160);
    expect(regional.label).toMatch(/^(?:\d+\s*(?:m|km))$/);

    const street = computeMapScaleBar(HOAN_KIEM.lat, 2048, 600);
    expect(street.widthPx).toBeGreaterThanOrEqual(40);
    expect(street.label).toMatch(/m$/);
  });

  it('builds safe OpenStreetMap link only for valid coordinates and never uses Google Maps', () => {
    const url = buildOpenStreetMapUrl(HOAN_KIEM.lat, HOAN_KIEM.lon);
    expect(url).toBe('https://www.openstreetmap.org/?mlat=21.028511&mlon=105.854165#map=17/21.028511/105.854165');
    expect(url).not.toContain('google.');

    expect(buildOpenStreetMapUrl(Number.NaN, 105)).toBeNull();
    expect(buildOpenStreetMapUrl(91, 105)).toBeNull();
    expect(buildOpenStreetMapUrl(21, -181)).toBeNull();
  });
});
