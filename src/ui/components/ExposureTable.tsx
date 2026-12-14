import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { InspectResult } from '../../core/types';
import { riskLabelVi } from '../i18n/vi';
import type { OfflineLocationMapProps } from './OfflineLocationMap';

export interface ExposureTableProps {
  readonly inspect: InspectResult;
  readonly thumbnailUrl?: string;
  readonly allowOnlineMapLink?: boolean;
}

type OfflineMapComponent = (props: OfflineLocationMapProps) => JSX.Element;

export function ExposureTable({
  inspect,
  thumbnailUrl,
  allowOnlineMapLink = false,
}: ExposureTableProps): JSX.Element {
  const [showThumbPreview, setShowThumbPreview] = useState(false);
  const [showOfflineMap, setShowOfflineMap] = useState(false);
  const [loadingMap, setLoadingMap] = useState(false);
  const [MapComponent, setMapComponent] = useState<OfflineMapComponent | null>(null);

  const toggleOfflineMap = async () => {
    if (showOfflineMap) {
      setShowOfflineMap(false);
      return;
    }
    if (!MapComponent) {
      setLoadingMap(true);
      try {
        const mod = await import('./OfflineLocationMap');
        setMapComponent(() => mod.OfflineLocationMap);
      } finally {
        setLoadingMap(false);
      }
    }
    setShowOfflineMap(true);
  };

  return (
    <div class="exposure-section">
      <h3 class="section-heading">Ảnh của bạn đang để lộ gì?</h3>

      {inspect.items.length === 0 ? (
        <div class="notice-box" role="status">
          Không phát hiện trường metadata nhạy cảm nào trong tệp gốc. Tệp vẫn được rà soát lại để bảo đảm sạch hoàn toàn.
        </div>
      ) : (
        <div class="exposure-table-wrap">
          <table class="exposure-table">
            <thead>
              <tr>
                <th scope="col">Mức cảnh báo</th>
                <th scope="col">Thông tin lộ</th>
                <th scope="col">Giá trị phát hiện</th>
                <th scope="col">Giải thích rủi ro</th>
              </tr>
            </thead>
            <tbody>
              {inspect.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <span class={`badge badge-${item.risk}`}>{riskLabelVi(item.risk)}</span>
                  </td>
                  <td>
                    <strong>{item.labelVi}</strong>
                  </td>
                  <td>
                    <span class="mono-value">{item.valueText}</span>
                    {item.category === 'gps' && inspect.gps ? (
                      <div class="file-submeta">
                        <div>(Hiển thị tọa độ văn bản — không nhúng bản đồ bên thứ ba)</div>
                        <button
                          type="button"
                          class="btn btn-sm"
                          style="margin-top: 0.4rem;"
                          aria-expanded={showOfflineMap}
                          disabled={loadingMap}
                          onClick={() => {
                            void toggleOfflineMap();
                          }}
                        >
                          {loadingMap
                            ? 'Đang mở bản đồ ngoại tuyến…'
                            : showOfflineMap
                              ? 'Ẩn bản đồ vị trí lộ ra'
                              : 'Xem bản đồ vị trí lộ ra (ngoại tuyến)'}
                        </button>
                      </div>
                    ) : null}
                  </td>
                  <td>{item.explanationVi}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showOfflineMap && inspect.gps && MapComponent ? (
        <MapComponent gps={inspect.gps} allowOnlineMapLink={allowOnlineMapLink} />
      ) : null}

      {inspect.format === 'pdf' ? (
        <div class="notice-box notice-warning" role="status">
          <strong>Lưu ý về PDF:</strong> Khi viết lại tài liệu sạch để xóa metadata, mọi <strong>chữ ký số</strong>{' '}
          (digital signature) và <strong>trường biểu mẫu tương tác</strong> (form AcroForm/Widget) sẽ bị loại bỏ hoặc mất
          hiệu lực xác thực. Nội dung văn bản và hình ảnh hiển thị trong trang vẫn giữ nguyên.
        </div>
      ) : null}

      {inspect.orientation > 1 ? (
        <div class="notice-box notice-warning" role="status">
          {inspect.format === 'png' || inspect.format === 'webp' ? (
            <>
              Ảnh {inspect.format.toUpperCase()} gốc có cờ xoay <strong>Orientation = {inspect.orientation}</strong>.
              ExifScrub giữ nguyên pixel lossless nên không tự xoay ảnh {inspect.format.toUpperCase()} — hãy kiểm tra
              tab <em>So sánh Trước / Sau</em> xem hướng ảnh đã đúng chưa sau khi xóa EXIF.
            </>
          ) : (
            <>
              Ảnh gốc có cờ xoay <strong>Orientation = {inspect.orientation}</strong>. ExifScrub tự động xoay thẳng
              pixel trước khi xóa EXIF để ảnh không bị nghiêng/lộn ngược khi đăng lên mạng.
            </>
          )}
        </div>
      ) : null}

      {thumbnailUrl ? (
        <div class="thumb-preview-box">
          <div>
            <strong>Phát hiện ảnh thu nhỏ (thumbnail) nhúng trong EXIF:</strong> Thumbnail này có thể chứa ảnh gốc
            trước khi cắt hoặc che vùng nhạy cảm. ExifScrub đã xóa bỏ hoàn toàn khỏi ảnh đầu ra.
          </div>
          <div class="file-actions">
            <button
              type="button"
              class="btn btn-sm"
              aria-expanded={showThumbPreview}
              onClick={() => {
                setShowThumbPreview((prev) => !prev);
              }}
            >
              {showThumbPreview ? 'Ẩn thumbnail gốc' : 'Xem thử thumbnail nhúng trong EXIF'}
            </button>
          </div>
          {showThumbPreview ? (
            <img
              src={thumbnailUrl}
              alt="Ảnh thu nhỏ nhúng bên trong EXIF của tệp gốc"
              class="thumb-preview-img"
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
