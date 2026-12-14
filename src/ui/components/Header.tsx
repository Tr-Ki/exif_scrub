import type { JSX } from 'preact';
import { MoonIcon, ShieldCheckIcon, SunIcon } from './Icons';

export interface HeaderProps {
  readonly theme: 'light' | 'dark';
  readonly onToggleTheme: () => void;
  readonly stripIccProfile: boolean;
  readonly onToggleStripIcc: (next: boolean) => void;
}

export function Header({
  theme,
  onToggleTheme,
  stripIccProfile,
  onToggleStripIcc,
}: HeaderProps): JSX.Element {
  return (
    <header class="app-header">
      <div class="brand-group">
        <div class="brand-mark" aria-hidden="true">
          <ShieldCheckIcon size={24} />
        </div>
        <div class="brand-copy">
          <div class="brand-title-row">
            <h1 class="brand-title">ExifScrub</h1>
            <span class="privacy-pill" aria-label="Xử lý hoàn toàn cục bộ trên trình duyệt">
              <span class="status-dot" aria-hidden="true" />
              100% trên trình duyệt · Không gửi ảnh ra ngoài
            </span>
          </div>
          <p class="brand-subtitle">
            Kiểm tra và xóa sạch dữ liệu ẩn (GPS, thiết bị, thumbnail nhúng) khỏi ảnh &amp; PDF trước khi đăng mạng.
          </p>
        </div>
      </div>

      <div class="header-controls">
        <label
          class="toggle-label"
          title="Hồ sơ màu ICC giúp giữ màu chuẩn trên màn hình rộng nhưng có thể tiết lộ loại màn hình thiết bị"
        >
          <input
            type="checkbox"
            checked={stripIccProfile}
            onChange={(e) => {
              onToggleStripIcc(e.currentTarget.checked);
            }}
          />
          <span>Xóa luôn hồ sơ màu ICC</span>
        </label>

        <button
          type="button"
          class="btn"
          aria-pressed={theme === 'dark'}
          aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
          onClick={onToggleTheme}
        >
          {theme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
          <span>{theme === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}</span>
        </button>
      </div>
    </header>
  );
}
