import type { JSX } from 'preact';
import type { CleanSuccess } from '../../core/types';
import { formatBytes, reencodeNoticeVi } from '../i18n/vi';

export interface CompareViewProps {
  readonly originalName: string;
  readonly originalSize: number;
  readonly beforeUrl?: string;
  readonly afterUrl?: string;
  readonly result: CleanSuccess;
}

export function CompareView({
  originalName,
  originalSize,
  beforeUrl,
  afterUrl,
  result,
}: CompareViewProps): JSX.Element {
  const savedBytes = originalSize - result.data.byteLength;
  const afterMetadataCount = result.verification.verified ? 0 : result.verification.remainingMarkers.length;

  return (
    <div class="compare-section">
      <h3 class="section-heading">So sánh Trước &amp; Sau khi làm sạch</h3>

      <div class="compare-grid">
        <div class="compare-pane">
          <h4 class="compare-pane-title">Trước (Tệp gốc)</h4>
          {beforeUrl ? (
            <img src={beforeUrl} alt={`Ảnh gốc ${originalName}`} class="compare-img" />
          ) : (
            <div class="notice-box" role="status">
              Bản xem trước ảnh gốc chưa che đã được giải phóng khỏi RAM ngay sau khi áp dụng che vùng nhạy cảm.
            </div>
          )}
          <ul class="compare-meta-list">
            <li>
              Tên tệp gốc: <span class="mono-value">{originalName}</span>
            </li>
            <li>Dung lượng: {formatBytes(originalSize)}</li>
            <li>Trường rủi ro phát hiện: {result.beforeInspect.totalFieldCount}</li>
            <li>
              Segment/Chunk metadata:{' '}
              {result.beforeInspect.rawMarkersFound.length > 0
                ? result.beforeInspect.rawMarkersFound.join(', ')
                : 'Không có'}
            </li>
          </ul>
        </div>

        <div class="compare-pane">
          <h4 class="compare-pane-title">Sau (Ảnh sạch sẵn sàng tải lên)</h4>
          {afterUrl ? (
            <img src={afterUrl} alt={`Ảnh đã xóa metadata ${result.randomName}`} class="compare-img" />
          ) : null}
          <ul class="compare-meta-list">
            <li>
              Tên ngẫu nhiên mới: <span class="mono-value">{result.randomName}</span>
            </li>
            <li>
              Dung lượng: {formatBytes(result.data.byteLength)}
              {savedBytes > 0 ? ` (giảm ${formatBytes(savedBytes)} metadata)` : ''}
            </li>
            <li>Trường nhạy cảm còn lại: {afterMetadataCount}</li>
            <li>
              Đã loại bỏ:{' '}
              {result.stripReport.removedMarkers.length > 0
                ? result.stripReport.removedMarkers.join(', ')
                : 'Không có metadata cần xóa'}
            </li>
          </ul>
        </div>
      </div>

      <div
        class={result.verification.verified ? 'notice-box badge-verified' : 'notice-box notice-error'}
        role="status"
      >
        <strong>{result.verification.summaryVi}</strong>
      </div>

      <div
        class={
          result.stripReport.reencodeReason === 'canvas-fallback'
            ? 'notice-box notice-warning'
            : 'notice-box'
        }
      >
        {reencodeNoticeVi(result.stripReport.reencodeReason, result.stripReport.keptIccProfile)}
      </div>
    </div>
  );
}
