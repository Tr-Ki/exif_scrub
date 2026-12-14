import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';

export interface DropZoneProps {
  readonly onFilesSelected: (files: readonly File[]) => void;
}

export function DropZone({ onFilesSelected }: DropZoneProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleFileList = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) {
      return;
    }
    onFilesSelected(Array.from(fileList));
  };

  const openPicker = () => {
    inputRef.current?.click();
  };

  return (
    <section aria-label="Chọn ảnh để làm sạch">
      <div
        role="button"
        tabIndex={0}
        class={dragging ? 'dropzone dropzone-active' : 'dropzone'}
        aria-label="Kéo thả ảnh vào đây hoặc nhấn Enter để chọn nhiều ảnh từ thiết bị"
        onClick={openPicker}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openPicker();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => {
          setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFileList(e.dataTransfer?.files ?? null);
        }}
      >
        <p class="dropzone-title">Kéo thả ảnh hoặc PDF vào đây, hoặc bấm để chọn nhiều tệp</p>
        <p class="dropzone-meta">
          Hỗ trợ JPEG, PNG, WebP, HEIC/HEIF và PDF · Xử lý tệp lớn 20MB+ trong Web Worker (giới hạn an toàn 100MB/tệp) ·
          Tên tệp tải về được tạo ngẫu nhiên để không lộ tên gốc.
        </p>
        <span class="btn btn-primary" aria-hidden="true">
          Chọn tệp từ thiết bị
        </span>
      </div>

      <input
        ref={inputRef}
        type="file"
        multiple
        tabIndex={-1}
        class="sr-only"
        aria-label="Chọn nhiều tệp ảnh hoặc PDF"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.pdf"
        onChange={(e) => {
          handleFileList(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />

      <div class="security-banner" role="note">
        <strong>Cam kết không lưu trữ:</strong> Ảnh chỉ nằm tạm trong RAM của tab này và không bao giờ
        được ghi vào bộ nhớ bền vững của trình duyệt. Mọi bản xem trước tạm thời được giải phóng ngay khi
        bạn xóa hoặc đóng trang.
      </div>
    </section>
  );
}
