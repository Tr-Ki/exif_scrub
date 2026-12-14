import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';

const COUNTRIES_URL =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson';
const PROVINCES_URL =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces_lines.geojson';

const OUT_PATH = join(process.cwd(), 'src', 'data', 'natural-earth-atlas.json');
const SCALE = 500; // 0.002 degree precision (~222m at equator; ideal for regional country/province map)
const MAX_ATLAS_GZIP_BYTES = 340 * 1024; // Leave >= 60 kB gzip headroom below 400 kB lazy chunk cap

function isSeaFocus(points) {
  for (const [lon, lat] of points) {
    if (lon >= 98 && lon <= 115 && lat >= 4 && lat <= 26) {
      return true;
    }
  }
  return false;
}

function polylineBboxSpan(points) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return Math.hypot(maxX - minX, maxY - minY);
}

function perpDistance(pt, a, b) {
  const [x, y] = pt;
  const [x1, y1] = a;
  const [x2, y2] = b;
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) {
    return Math.hypot(x - x1, y - y1);
  }
  const t = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy);
  const clamped = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (x1 + clamped * dx), y - (y1 + clamped * dy));
}

function douglasPeucker(points, tolerance) {
  if (points.length <= 2) {
    return points;
  }
  let maxDist = 0;
  let maxIdx = 0;
  const first = points[0];
  const last = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpDistance(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > tolerance) {
    const left = douglasPeucker(points.slice(0, maxIdx + 1), tolerance);
    const right = douglasPeucker(points.slice(maxIdx), tolerance);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

/**
 * Splits polylines across +/-180 deg antimeridian jumps so SVG Mercator paths
 * never draw full-width horizontal wraparound lines.
 */
function splitAntimeridian(coords) {
  const parts = [];
  let current = [];
  for (const pt of coords) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lon = pt[0];
    const lat = Math.max(-85, Math.min(85, pt[1]));
    if (current.length > 0) {
      const prev = current[current.length - 1];
      if (Math.abs(lon - prev[0]) > 180) {
        if (current.length >= 2) parts.push(current);
        current = [];
      }
    }
    current.push([lon, lat]);
  }
  if (current.length >= 2) parts.push(current);
  return parts;
}

function deltaEncode(points) {
  const flat = [];
  let prevX = 0;
  let prevY = 0;
  let kept = 0;
  for (let i = 0; i < points.length; i++) {
    const x = Math.round(points[i][0] * SCALE);
    const y = Math.round(points[i][1] * SCALE);
    if (kept === 0) {
      flat.push(x, y);
      prevX = x;
      prevY = y;
      kept += 1;
    } else {
      const dx = x - prevX;
      const dy = y - prevY;
      if (dx === 0 && dy === 0) continue;
      flat.push(dx, dy);
      prevX = x;
      prevY = y;
      kept += 1;
    }
  }
  return kept >= 2 ? flat : null;
}

function encodeLineList(rawLines, focusTol, globalTol, minGlobalSpanDeg = 0) {
  const encoded = [];
  for (const raw of rawLines) {
    for (const seg of splitAntimeridian(raw)) {
      const sea = isSeaFocus(seg);
      if (!sea && minGlobalSpanDeg > 0 && polylineBboxSpan(seg) < minGlobalSpanDeg) {
        continue;
      }
      const tol = sea ? focusTol : globalTol;
      const simplified = douglasPeucker(seg, tol);
      if (simplified.length < 2) continue;
      const flat = deltaEncode(simplified);
      if (flat) {
        encoded.push(flat);
      }
    }
  }
  return encoded;
}

function extractRingsFromGeoJson(fc) {
  const rings = [];
  for (const feat of fc.features ?? []) {
    const geom = feat.geometry;
    if (!geom) continue;
    if (geom.type === 'Polygon') {
      if (geom.coordinates[0]) rings.push(geom.coordinates[0]);
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        if (poly[0]) rings.push(poly[0]);
      }
    }
  }
  return rings;
}

function extractLinesFromGeoJson(fc) {
  const lines = [];
  for (const feat of fc.features ?? []) {
    const geom = feat.geometry;
    if (!geom) continue;
    if (geom.type === 'LineString') {
      lines.push(geom.coordinates);
    } else if (geom.type === 'MultiLineString') {
      for (const line of geom.coordinates) {
        lines.push(line);
      }
    }
  }
  return lines;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return await res.json();
}

async function main() {
  console.log('Downloading Natural Earth 50m countries & 10m states/provinces lines...');
  const [countriesGeo, provincesGeo] = await Promise.all([
    fetchJson(COUNTRIES_URL),
    fetchJson(PROVINCES_URL),
  ]);

  const rawRings = extractRingsFromGeoJson(countriesGeo);
  const rawProvinces = extractLinesFromGeoJson(provincesGeo);

  const countries = encodeLineList(rawRings, 0.015, 0.08, 0.2);
  // Keep every province/state border inside SEA/Vietnam and all major borders >= 0.45 deg globally
  const provinces = encodeLineList(rawProvinces, 0.02, 0.16, 0.45);

  const payload = {
    source: 'Natural Earth (Public Domain)',
    scale: SCALE,
    countries,
    provinces,
  };

  const json = JSON.stringify(payload);
  const gzBytes = gzipSync(Buffer.from(json, 'utf8')).length;
  console.log(
    `Generated atlas: countries=${countries.length}, provinces=${provinces.length}, raw=${(Buffer.byteLength(json) / 1024).toFixed(2)} kB, gzip=${(gzBytes / 1024).toFixed(2)} kB`,
  );

  if (gzBytes > MAX_ATLAS_GZIP_BYTES) {
    throw new Error(`Atlas gzipped size ${gzBytes} exceeds safety ceiling ${MAX_ATLAS_GZIP_BYTES}`);
  }

  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, json, 'utf8');
  console.log(`Wrote ${OUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
