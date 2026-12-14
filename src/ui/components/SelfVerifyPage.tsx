import type { JSX } from 'preact';
import { useMemo } from 'preact/hooks';
import { CheckCircleIcon, ShieldCheckIcon, WifiOffIcon } from './Icons';

interface ParsedCspDirective {
  readonly name: string;
  readonly value: string;
  readonly noteVi: string;
}

const DIRECTIVE_NOTES: Record<string, string> = {
  'default-src': 'Chỉ cho phép tải tài nguyên mặc định từ chính origin hiện tại.',
  'connect-src': "Khóa chặt mọi lệnh fetch/XHR/WebSocket từ trang web — trình duyệt chặn ở tầng mạng.",
  'img-src': 'Chỉ cho phép ảnh nội bộ hoặc bản xem trước blob/data trong RAM.',
  'script-src': "Chỉ chạy mã JS cục bộ ('self') và biên dịch WASM cục bộ ('wasm-unsafe-eval').",
  'style-src': 'Chỉ áp dụng CSS cục bộ đóng gói cùng ứng dụng.',
  'worker-src': 'Chỉ cho phép chạy Web Worker / Service Worker từ chính origin.',
  'font-src': 'Cấm tải font chữ từ CDN bên thứ ba (Google Fonts, v.v.).',
  'object-src': 'Chặn hoàn toàn plugin nhúng (Flash/Java/ActiveX).',
  'base-uri': 'Chặn thẻ <base> làm lệch đường dẫn tương đối.',
  'form-action': 'Chặn gửi dữ liệu qua thẻ <form> đi bất kỳ đâu.',
};

function readMetaCsp(): { raw: string; directives: ParsedCspDirective[] } {
  if (typeof document === 'undefined') {
    return { raw: '', directives: [] };
  }
  const raw = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')?.trim() ?? '';
  if (!raw) {
    return { raw: '', directives: [] };
  }
  const directives = raw
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const spaceIdx = part.indexOf(' ');
      const name = spaceIdx === -1 ? part : part.slice(0, spaceIdx);
      const value = spaceIdx === -1 ? '(mặc định)' : part.slice(spaceIdx + 1).trim();
      return {
        name,
        value,
        noteVi: DIRECTIVE_NOTES[name] ?? 'Chính sách hạn chế tài nguyên bổ sung.',
      };
    });
  return { raw, directives };
}

export function SelfVerifyPage(): JSX.Element {
  const cspInfo = useMemo(() => readMetaCsp(), []);
  const blocksConnect = cspInfo.directives.some((d) => d.name === 'connect-src' && d.value === "'none'");

  return (
    <section class="info-page" aria-labelledby="self-verify-title">
      <div class="info-page-header">
        <span class="hero-eyebrow">
          <WifiOffIcon size={14} />
          Zero-Trust Verification
        </span>
        <h2 id="self-verify-title" class="info-page-title">
          Tự kiểm chứng: 0 Request gửi dữ liệu ra ngoài
        </h2>
        <p class="info-page-lead">
          Đừng chỉ tin lời giới thiệu — bạn có thể tự kiểm tra trực tiếp bằng DevTools ngay trên tab này.
        </p>
      </div>

      <div class="threat-grid">
        <article class="info-card info-card-protect">
          <div class="info-card-heading">
            <WifiOffIcon size={20} />
            <h3>1. Kiểm tra bằng tab Network trong DevTools</h3>
          </div>
          <ol class="info-list">
            <li>
              Nhấn <strong>F12</strong> (hoặc <code>Ctrl+Shift+I</code> / <code>Cmd+Option+I</code> trên macOS) và mở
              tab <strong>Network</strong>.
            </li>
            <li>
              Tích chọn <strong>Preserve log</strong>, sau đó quay lại tab <em>Làm sạch tệp</em> và kéo thả ảnh hoặc PDF
              vào ExifScrub.
            </li>
            <li>
              Quan sát danh sách request: quá trình xóa EXIF và che vùng không phát sinh thêm bất kỳ request ra tên miền
              ngoài hay request <code>POST</code> nào mang dữ liệu tệp (chỉ tạo URL nội bộ <code>blob:</code> trong RAM).
            </li>
            <li>
              Nếu bạn bấm <em>Quét chữ nhạy cảm OCR</em> lần đầu, trình duyệt chỉ tải các file <code>.js</code> cục bộ
              thuộc chính trang web (hoặc đọc từ Cache nếu đã bật offline) — hoàn toàn không kết nối tới CDN nào.
            </li>
            <li>
              Nếu bạn mở <em>Bản đồ vị trí lộ ra (ngoại tuyến)</em> trên ảnh còn GPS, trình duyệt chỉ tải chunk SVG + dữ
              liệu Natural Earth nội bộ từ chính trang web (<strong>0 request ra tile server hay API bản đồ</strong>).
              Mọi request ngoài chỉ có thể xảy ra nếu bạn tự bấm mở tab mới liên kết <em>OpenStreetMap</em> sau dòng
              cảnh báo.
            </li>
            <li>
              Để kiểm tra CSP đầy đủ từ máy chủ, bấm vào dòng request HTML đầu tiên trong tab Network → xem mục{' '}
              <strong>Response Headers</strong> → đối chiếu dòng <code>Content-Security-Policy</code>.
            </li>
            <li>
              <strong>Phạm vi chạy ngoại tuyến (PWA):</strong> Sau lần mở trang đầu tiên, làm sạch{' '}
              <code>JPEG/PNG/WebP</code> và che vùng thủ công luôn chạy offline; các tính năng tải theo nhu cầu (
              <code>PDF</code>, <code>HEIC</code>, <code>jsQR</code> dự phòng, <code>OCR vie+eng</code>) được giữ trong
              Cache Storage cho lần dùng offline tiếp theo chỉ sau khi bạn đã bật ít nhất 1 lần lúc có mạng (
              <code>/sw.js</code> dùng <code>Cache-Control: no-cache</code> và tự xóa cache phiên bản build cũ).
            </li>
          </ol>
        </article>

        <article class="info-card">
          <div class="info-card-heading">
            <ShieldCheckIcon size={20} />
            <h3>2. Chính sách CSP đang đọc từ thẻ &lt;meta&gt;</h3>
          </div>

          <div class={blocksConnect ? 'notice-box badge-verified' : 'notice-box notice-warning'} role="status">
            <CheckCircleIcon size={16} />{' '}
            <strong>
              {blocksConnect
                ? "Thẻ <meta> CSP hiện hành đang khóa connect-src 'none'."
                : 'Không phát hiện cấu hình connect-src none trên thẻ <meta>.'}
            </strong>
          </div>

          <p class="dropzone-meta" style="margin-top: 0.65rem;">
            Chính sách dưới đây được đọc trực tiếp từ DOM (<code>&lt;meta http-equiv=&quot;Content-Security-Policy&quot;&gt;</code>)
            chứ <strong>không gọi fetch()</strong> vì <code>connect-src &apos;none&apos;</code> chặn cả kết nối về chính
            origin.
          </p>

          <ul class="csp-directive-list" aria-label="Danh sách directive CSP hiện hành">
            {cspInfo.directives.map((dir) => (
              <li key={dir.name} class="csp-directive-item">
                <div>
                  <code class="mono-value">
                    <strong>{dir.name}</strong> {dir.value}
                  </code>
                </div>
                <span class="file-submeta">{dir.noteVi}</span>
              </li>
            ))}
          </ul>

          <div class="notice-box notice-warning" role="note">
            <strong>Giới hạn kỹ thuật của &lt;meta&gt; CSP so với HTTP Header:</strong> Thẻ <code>&lt;meta&gt;</code>{' '}
            không hỗ trợ một số chỉ thị như <code>frame-ancestors</code> (chống nhúng iframe) hay báo cáo vi phạm, và
            Web Worker riêng chỉ kế thừa đầy đủ chính sách từ <strong>HTTP Response Header</strong>. Vì vậy khi deploy
            lên Vercel/Cloudflare Pages, cấu hình trong <code>vercel.json</code> và <code>public/_headers</code> mới là
            lớp khóa bảo mật đầy đủ nhất.
          </div>
        </article>
      </div>
    </section>
  );
}
