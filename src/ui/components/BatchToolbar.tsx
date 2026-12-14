import type { JSX } from 'preact';
import type { BatchItem } from '../../workers/batch';
import { ArchiveIcon, TrashIcon } from './Icons';

export interface BatchToolbarProps {
  readonly items: readonly BatchItem[];
  readonly onDownloadAllZip: () => void;
  readonly onClearAll: () => void;
}

export function BatchToolbar({ items, onDownloadAllZip, onClearAll }: BatchToolbarProps): JSX.Element | null {
  if (items.length === 0) {
    return null;
  }

  const doneCount = items.filter((item) => item.status === 'done').length;
  const processingCount = items.filter((item) => item.status === 'processing' || item.status === 'pending').length;
  const errorCount = items.filter((item) => item.status === 'error').length;

  return (
    <section class="batch-toolbar" aria-label="Điều khiển lô xử lý">
      <p class="batch-summary" aria-live="polite">
        Tổng cộng {items.length} tệp: {doneCount} đã làm sạch
        {processingCount > 0 ? `, ${processingCount} đang xử lý` : ''}
        {errorCount > 0 ? `, ${errorCount} lỗi` : ''}
      </p>
      <div class="batch-actions">
        <button
          type="button"
          class="btn btn-primary"
          disabled={doneCount === 0}
          onClick={onDownloadAllZip}
        >
          <ArchiveIcon size={16} />
          <span>Tải tất cả (.zip) ({doneCount})</span>
        </button>
        <button
          type="button"
          class="btn btn-danger"
          onClick={onClearAll}
        >
          <TrashIcon size={15} />
          <span>Xóa tất cả &amp; giải phóng RAM</span>
        </button>
      </div>
    </section>
  );
}
