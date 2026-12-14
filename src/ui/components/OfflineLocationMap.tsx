import type { JSX } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import {
  buildAtlasSvgPaths,
  buildOpenStreetMapUrl,
  clampLatitude,
  computeAccuracyComparison,
  computeMapScaleBar,
  metersPerNormalizedUnit,
  projectMercator,
  type OfflineAtlasData,
} from '../../core/geo-map';
import type { GpsLocationInfo } from '../../core/types';
import atlasJson from '../../data/natural-earth-atlas.json';

export interface OfflineLocationMapProps {
  readonly gps: GpsLocationInfo;
  readonly allowOnlineMapLink: boolean;
}

const SVG_WIDTH = 600;
const SVG_HEIGHT = 340;
const MIN_ZOOM = 1;
const DEFAULT_ZOOM = 32;
const MAX_ZOOM = 4096;

const ATLAS_DATA = atlasJson as OfflineAtlasData;

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

function unprojectMercatorOffset(
  centerLat: number,
  centerLon: number,
  dxPx: number,
  dyPx: number,
  zoom: number,
): { readonly lat: number; readonly lon: number } {
  const { nx, ny } = projectMercator(centerLat, centerLon);
  const pxScale = SVG_WIDTH * zoom;
  const nextNx = Math.max(0, Math.min(1, nx - dxPx / pxScale));
  const nextNy = Math.max(0.01, Math.min(0.99, ny - dyPx / pxScale));
  const lon = nextNx * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - 2 * nextNy)));
  const lat = clampLatitude((latRad * 180) / Math.PI);
  return { lat, lon };
}

export function OfflineLocationMap({ gps, allowOnlineMapLink }: OfflineLocationMapProps): JSX.Element {
  const [centerLat, setCenterLat] = useState(gps.latitude);
  const [centerLon, setCenterLon] = useState(gps.longitude);
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const pinchDistRef = useRef<number | null>(null);

  const svgPaths = useMemo(
    () =>
      buildAtlasSvgPaths(
        ATLAS_DATA,
        { centerLat, centerLon, zoom, width: SVG_WIDTH, height: SVG_HEIGHT },
        gps.latitude,
        gps.longitude,
        gps.accuracyMeters,
      ),
    [centerLat, centerLon, zoom, gps.latitude, gps.longitude, gps.accuracyMeters],
  );

  const accuracyInfo = useMemo(
    () => computeAccuracyComparison(gps.accuracyMeters, gps.accuracySource),
    [gps.accuracyMeters, gps.accuracySource],
  );

  const scaleBar = useMemo(() => computeMapScaleBar(centerLat, zoom, SVG_WIDTH), [centerLat, zoom]);

  const osmUrl = useMemo(
    () => (allowOnlineMapLink ? buildOpenStreetMapUrl(gps.latitude, gps.longitude) : null),
    [allowOnlineMapLink, gps.latitude, gps.longitude],
  );

  const resetView = () => {
    setCenterLat(gps.latitude);
    setCenterLon(gps.longitude);
    setZoom(DEFAULT_ZOOM);
  };

  const panByPixels = (dxPx: number, dyPx: number) => {
    const next = unprojectMercatorOffset(centerLat, centerLon, dxPx, dyPx, zoom);
    setCenterLat(next.lat);
    setCenterLon(next.lon);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setZoom((z) => clampZoom(z * 2));
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      setZoom((z) => clampZoom(z / 2));
    } else if (e.key === '0') {
      e.preventDefault();
      resetView();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      panByPixels(60, 0);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      panByPixels(-60, 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      panByPixels(0, 60);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      panByPixels(0, -60);
    }
  };

  const handleWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.5 : 1 / 1.5;
    setZoom((z) => clampZoom(Math.round(z * factor * 100) / 100));
  };

  // Show exact scaled error circle once zoomed in cleanly, with a soft minimum indicator when zoomed out
  const renderedRingRadius = Math.max(8, Math.min(130, svgPaths.accuracyRadiusPx));
  const pinInBounds =
    svgPaths.pinX >= -40 && svgPaths.pinX <= SVG_WIDTH + 40 && svgPaths.pinY >= -40 && svgPaths.pinY <= SVG_HEIGHT + 40;

  // Compute proportional percentages for visual comparison bar (cap at 150 m street baseline or error radius if larger)
  const compareMaxMeters = Math.max(150, accuracyInfo.accuracyMeters);
  const housePct = Math.max(4, Math.round((12 / compareMaxMeters) * 100));
  const accuracyPct = Math.max(5, Math.round((accuracyInfo.accuracyMeters / compareMaxMeters) * 100));
  const streetPct = Math.max(12, Math.round((150 / compareMaxMeters) * 100));

  // Coarse lat/lon grid lines in normalized screen coordinates for orientation reference
  const graticuleLines = useMemo(() => {
    const center = projectMercator(centerLat, centerLon);
    const pxScale = SVG_WIDTH * zoom;
    const stepDeg = zoom >= 64 ? 1 : zoom >= 8 ? 5 : 30;
    const verticals: number[] = [];
    const horizontals: number[] = [];
    for (let lon = -180; lon <= 180; lon += stepDeg) {
      const { nx } = projectMercator(0, lon);
      const sx = (nx - center.nx) * pxScale + SVG_WIDTH / 2;
      if (sx >= 0 && sx <= SVG_WIDTH) verticals.push(sx);
    }
    for (let lat = -80; lat <= 80; lat += stepDeg) {
      const { ny } = projectMercator(lat, 0);
      const sy = (ny - center.ny) * pxScale + SVG_HEIGHT / 2;
      if (sy >= 0 && sy <= SVG_HEIGHT) horizontals.push(sy);
    }
    return { verticals, horizontals };
  }, [centerLat, centerLon, zoom]);

  const coordText = `${gps.latitude.toFixed(6)}, ${gps.longitude.toFixed(6)}`;
  const viewMetersWidth = Math.round(metersPerNormalizedUnit(centerLat) / zoom);
  const viewSpanLabel = viewMetersWidth >= 1000 ? `${Math.round(viewMetersWidth / 1000)} km` : `${viewMetersWidth} m`;

  return (
    <div class="offline-map-panel" role="region" aria-label="Bản đồ vị trí lộ ra ngoại tuyến">
      <div class="offline-map-toolbar">
        <div>
          <strong class="offline-map-heading">Bản đồ vị trí lộ ra (100% ngoại tuyến)</strong>
          <div class="file-submeta">
            Tọa độ: <code class="mono-value">{coordText}</code> · Thu phóng {zoom.toFixed(zoom < 10 ? 1 : 0)}× (bề rộng
            khung ~{viewSpanLabel})
          </div>
        </div>
        <div class="file-actions">
          <button
            type="button"
            class="btn btn-sm"
            aria-label="Phóng to bản đồ ngoại tuyến"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => {
              setZoom((z) => clampZoom(z * 2));
            }}
          >
            + Phóng to
          </button>
          <button
            type="button"
            class="btn btn-sm"
            aria-label="Thu nhỏ bản đồ ngoại tuyến"
            disabled={zoom <= MIN_ZOOM}
            onClick={() => {
              setZoom((z) => clampZoom(z / 2));
            }}
          >
            − Thu nhỏ
          </button>
          <button
            type="button"
            class="btn btn-sm"
            aria-label="Đặt lại tâm bản đồ về vị trí GPS"
            onClick={resetView}
          >
            Về tâm GPS
          </button>
        </div>
      </div>

      <p class="notice-box notice-warning offline-map-disclaimer" role="note">
        <strong>Lưu ý phạm vi hiển thị:</strong> Bản đồ ngoại tuyến chỉ cho thấy khu vực (đường biên quốc gia và
        tỉnh/thành từ Natural Earth, Public Domain), <strong>không thấy được phố hay số nhà</strong>. Dữ liệu bản đồ đã
        được lược giản để giữ dung lượng nhẹ nên có thể thiếu chi tiết ranh giới nhỏ ngoài khu vực Đông Nam Á.
      </p>

      <div
        class="offline-map-stage"
        role="group"
        tabIndex={0}
        aria-label={`Khung bản đồ tương tác tại tọa độ ${coordText}, thu phóng ${zoom.toFixed(0)}x. Dùng phím +, -, 0 hoặc phím mũi tên để điều khiển.`}
        onKeyDown={handleKeyDown}
      >
        <svg
          class="offline-map-svg"
          viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
          role="img"
          aria-label={`Bản đồ vector ngoại tuyến tại tọa độ ${coordText}, bán kính sai số khoảng ${accuracyInfo.accuracyMeters} mét`}
          onWheel={handleWheel}
          onPointerDown={(e) => {
            dragRef.current = { x: e.clientX, y: e.clientY };
            if (typeof e.currentTarget.setPointerCapture === 'function') {
              e.currentTarget.setPointerCapture(e.pointerId);
            }
          }}
          onPointerMove={(e) => {
            if (!dragRef.current) return;
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            dragRef.current = { x: e.clientX, y: e.clientY };
            panByPixels(dx, dy);
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          onTouchStart={(e) => {
            if (e.touches.length === 2) {
              const t0 = e.touches[0];
              const t1 = e.touches[1];
              if (t0 && t1) {
                pinchDistRef.current = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
              }
            }
          }}
          onTouchMove={(e) => {
            if (e.touches.length === 2 && pinchDistRef.current !== null) {
              const t0 = e.touches[0];
              const t1 = e.touches[1];
              if (!t0 || !t1) return;
              const nextDist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
              if (pinchDistRef.current > 0 && nextDist > 0) {
                const ratio = nextDist / pinchDistRef.current;
                pinchDistRef.current = nextDist;
                setZoom((z) => clampZoom(z * ratio));
              }
            }
          }}
          onTouchEnd={() => {
            pinchDistRef.current = null;
          }}
        >
          <title>Bản đồ vector ngoại tuyến vị trí GPS trong ảnh ({coordText})</title>
          <desc>
            {`Bản đồ Natural Earth hiển thị ranh giới quốc gia và tỉnh thành quanh tọa độ ${coordText}. Vòng tròn sai số có bán kính ${accuracyInfo.accuracyMeters} mét (${accuracyInfo.summaryVi}).`}
          </desc>

          <rect x="0" y="0" width={SVG_WIDTH} height={SVG_HEIGHT} class="map-ocean" />

          <g aria-hidden="true">
            {graticuleLines.verticals.map((x) => (
              <line key={`v-${x.toFixed(1)}`} x1={x} y1={0} x2={x} y2={SVG_HEIGHT} class="map-grid-line" />
            ))}
            {graticuleLines.horizontals.map((y) => (
              <line key={`h-${y.toFixed(1)}`} x1={0} y1={y} x2={SVG_WIDTH} y2={y} class="map-grid-line" />
            ))}
          </g>

          <g class="map-countries" aria-hidden="true">
            {svgPaths.countryPaths.map((d, idx) => (
              <path key={`c-${idx}`} d={d} class="map-country-path" />
            ))}
          </g>

          <g class="map-provinces" aria-hidden="true">
            {svgPaths.provincePaths.map((d, idx) => (
              <path key={`p-${idx}`} d={d} class="map-province-path" />
            ))}
          </g>

          {pinInBounds ? (
            <g>
              <circle
                cx={svgPaths.pinX}
                cy={svgPaths.pinY}
                r={renderedRingRadius}
                class="map-accuracy-ring"
              />
              <circle cx={svgPaths.pinX} cy={svgPaths.pinY} r={5} class="map-pin-core" />
              <circle cx={svgPaths.pinX} cy={svgPaths.pinY} r={2} class="map-pin-dot" />
            </g>
          ) : null}

          <g transform={`translate(16, ${SVG_HEIGHT - 28})`} aria-hidden="true">
            <rect x="-6" y="-14" width={scaleBar.widthPx + 14} height={24} rx="4" class="map-scale-bg" />
            <path d={`M0,2 L0,6 L${scaleBar.widthPx},6 L${scaleBar.widthPx},2`} class="map-scale-stroke" />
            <text x={scaleBar.widthPx / 2} y="-2" text-anchor="middle" class="map-scale-text">
              {scaleBar.label}
            </text>
          </g>
        </svg>
      </div>

      <div class="accuracy-compare-card">
        <div class="accuracy-compare-header">
          <strong>{accuracyInfo.headingVi}</strong>
          <span class="file-submeta">{accuracyInfo.summaryVi}</span>
        </div>
        <div class="accuracy-ruler-list" aria-label="Thước tỷ lệ trực quan so sánh sai số GPS">
          <div class="accuracy-ruler-row">
            <span class="accuracy-ruler-label">1 căn nhà (~12 m)</span>
            <div class="accuracy-ruler-track">
              <div class="accuracy-bar accuracy-bar-house" style={{ width: `${housePct}%` }} />
            </div>
          </div>
          <div class="accuracy-ruler-row">
            <span class="accuracy-ruler-label">
              {gps.accuracySource === 'estimated'
                ? `Ước lượng (±${accuracyInfo.accuracyMeters} m)`
                : `Sai số EXIF (±${accuracyInfo.accuracyMeters} m)`}
            </span>
            <div class="accuracy-ruler-track">
              <div class="accuracy-bar accuracy-bar-gps" style={{ width: `${accuracyPct}%` }} />
            </div>
          </div>
          <div class="accuracy-ruler-row">
            <span class="accuracy-ruler-label">1 con phố (~150 m)</span>
            <div class="accuracy-ruler-track">
              <div class="accuracy-bar accuracy-bar-street" style={{ width: `${streetPct}%` }} />
            </div>
          </div>
        </div>
      </div>

      {allowOnlineMapLink && osmUrl ? (
        <div class="online-map-box">
          <p class="file-submeta">
            <strong>Cảnh báo trước khi mở:</strong> Tọa độ sẽ được gửi cho OpenStreetMap khi bạn mở.
          </p>
          <a
            href={osmUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-sm"
          >
            Xem trên bản đồ trực tuyến (OpenStreetMap)
          </a>
        </div>
      ) : null}
    </div>
  );
}
