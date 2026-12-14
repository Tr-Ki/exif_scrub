import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { BatchItem } from '../../workers/batch';
import { errorMessageVi, formatBytes } from '../i18n/vi';
import { CompareView } from './CompareView';
import { ExposureTable } from './ExposureTable';

export interface FileCardProps {
  readonly item: BatchItem;
  readonly onRemove: (id: string) => void;
}

export function FileCard({ item, onRemove }: FileCardProps): JSX.Element {
  const [activeTab, setActiveTab] = useState<'exposure' | 'compare'>('exposure');

  return (
    <li class="file-card" aria-label={`Tệp ${item.originalName}`}>
      <div class="file-card-header">
        <div class="file-title-block">
          <h2 class="file-name">{item.originalName}</h2>
          <div class="file-submeta">
            <span>{formatBytes(item.originalSize)}</span>
            {item.status === 'pending' ? <span class="badge badge-low">Đang chờ xử lý</span> : null}
            {item.status === 'processing' ? (
              <span class="badge badge-medium">Đang phân tích &amp; làm sạch…</span>
            ) : null}
            {item.status === 'done' && item.result ? (
              <span class={item.result.verification.verified ? 'badge badge-verified' : 'badge badge-high'}>
                {item.result.verification.summaryVi}
              </span>
            ) : null}
            {item.status === 'error' ? <span class="badge badge-high">Xử lý thất bại</span> : null}
          </div>
        </div>

        <div class="file-actions">
          {item.status === 'done' && item.result && item.afterUrl ? (
            <a
              href={item.afterUrl}
              download={item.result.randomName}
              class="btn btn-primary btn-sm"
              aria-label={`Tải ảnh sạch ${item.result.randomName}`}
            >
              Tải ảnh sạch
            </a>
          ) : null}
          <button
            type="button"
            class="btn btn-sm"
            aria-label={`Xóa tệp ${item.originalName} khỏi danh sách`}
            onClick={() => {
              onRemove(item.id);
            }}
          >
            Xóa
          </button>
        </div>
      </div>

      {item.largeFileWarning ? (
        <div class="notice-box notice-warning" role="status">
          Tệp có dung lượng lớn (&gt; 50 MB). Đang xử lý tuần tự trong Web Worker để tránh quá tải bộ nhớ thiết bị.
        </div>
      ) : null}

      {item.status === 'error' && item.error ? (
        <div class="notice-box notice-error" role="alert">
          {errorMessageVi(item.error.code, item.error.detail)}
        </div>
      ) : null}

      {item.status === 'done' && item.result ? (
        <>
          <div class="card-tabs" role="tablist" aria-label={`Chi tiết ${item.originalName}`}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'exposure'}
              class={activeTab === 'exposure' ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
              onClick={() => {
                setActiveTab('exposure');
              }}
            >
              Ảnh đang để lộ gì ({item.result.beforeInspect.totalFieldCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'compare'}
              class={activeTab === 'compare' ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
              onClick={() => {
                setActiveTab('compare');
              }}
            >
              So sánh Trước / Sau
            </button>
          </div>

          {activeTab === 'exposure' ? (
            <ExposureTable inspect={item.result.beforeInspect} thumbnailUrl={item.thumbnailUrl} />
          ) : (
            <CompareView
              originalName={item.originalName}
              originalSize={item.originalSize}
              beforeUrl={item.beforeUrl}
              afterUrl={item.afterUrl}
              result={item.result}
            />
          )}
        </>
      ) : null}
    </li>
  );
}
