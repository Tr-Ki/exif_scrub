import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { EyeOffIcon, LayersIcon, ShieldCheckIcon, UploadCloudIcon, WifiOffIcon } from './Icons';

export interface DropZoneProps {
  readonly onFilesSelected: (files: readonly File[]) => void;
}

const SUPPORTED_BADGES = ['JPEG', 'PNG', 'WebP', 'HEIC/HEIF', 'PDF'] as const;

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
      <div class="hero-intro">
        <span class="hero-eyebrow">
          <WifiOffIcon size={14} />
          Zero-Network Privacy Vault
        </span>
        <h2 class="hero-heading">Làm sạch metadata &amp; che thông tin nhạy cảm ngay trên RAM</h2>
        <p class="hero-lead">
          Tất cả xử lý diễn ra trực tiếp trong trình duyệt qua Web Worker &amp; WASM cục bộ, không tải lên máy chủ và
          tự hủy dữ liệu ngay khi đóng tab.
        </p>
      </div>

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
        <div class="dropzone-emblem" aria-hidden="true">
          <UploadCloudIcon size={28} />
        </div>
        <p class="dropzone-title">Kéo thả ảnh hoặc PDF vào đây, hoặc bấm để chọn nhiều tệp</p>
        <p class="dropzone-meta">
          Xử lý tệp lớn 20MB+ mượt mà trong Web Worker (giới hạn an toàn 100MB/tệp) · Tên tệp tải về được sinh ngẫu
          nhiên để không lộ tên gốc.
        </p>
        <div class="format-pills" aria-hidden="true">
          {SUPPORTED_BADGES.map((fmt) => (
            <span key={fmt} class="format-pill">
              {fmt}
            </span>
          ))}
        </div>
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

      <div class="trust-grid">
        <article class="trust-card">
          <div class="trust-card-icon" aria-hidden="true">
            <LayersIcon size={18} />
          </div>
          <div>
            <h3 class="trust-card-title">Lọc danh sách trắng không giảm nét</h3>
            <p class="trust-card-desc">
              Xóa EXIF, XMP, IPTC, C2PA, thumbnail nhúng &amp; dữ liệu sau EOI ở cấp byte cho JPEG/PNG/WebP, viết lại
              tài liệu sạch cho PDF.
            </p>
          </div>
        </article>

        <article class="trust-card">
          <div class="trust-card-icon" aria-hidden="true">
            <EyeOffIcon size={18} />
          </div>
          <div>
            <h3 class="trust-card-title">Che phủ điểm ảnh không thể khôi phục</h3>
            <p class="trust-card-desc">
              Dùng Phủ đen đặc hoặc Pixelate khối lớn (từ chối blur), kèm quét QR &amp; OCR cục bộ{' '}
              <code>vie+eng</code> để bạn tự xác nhận từng vùng.
            </p>
          </div>
        </article>

        <article class="trust-card">
          <div class="trust-card-icon" aria-hidden="true">
            <ShieldCheckIcon size={18} />
          </div>
          <div>
            <h3 class="trust-card-title">Tái kiểm định Fail-Closed</h3>
            <p class="trust-card-desc">
              Mỗi tệp xuất ra đều được đọc kiểm tra lại tự động; khóa chặt CSP{' '}
              <code>connect-src &apos;none&apos;</code> chặn mọi request gửi dữ liệu ra ngoài.
            </p>
          </div>
        </article>
      </div>

      <div class="security-banner" role="note">
        <ShieldCheckIcon size={18} />
        <div>
          <strong>Cam kết không lưu trữ tệp người dùng:</strong> Ảnh và PDF của bạn chỉ nằm tạm trong RAM của tab này
          và không bao giờ được lưu vào bộ nhớ bền vững hay Cache Storage (mọi bản xem trước bị hủy ngay khi xóa hoặc
          đóng trang). Bộ nhớ đệm PWA ngoại tuyến chỉ lưu mã tĩnh của ứng dụng (HTML/JS/CSS):{' '}
          <strong>JPEG/PNG/WebP và che vùng thủ công luôn chạy được khi mất mạng</strong> ngay sau lần mở trang đầu
          tiên; riêng các gói tải chậm (<code>PDF</code>, <code>HEIC</code>, quét <code>QR</code> dự phòng và{' '}
          <code>OCR ~5.7 MB</code>) chỉ chạy ngoại tuyến sau khi bạn đã kích hoạt chúng ít nhất 1 lần lúc có mạng.
        </div>
      </div>
    </section>
  );
}
