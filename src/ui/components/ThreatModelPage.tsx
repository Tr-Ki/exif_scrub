import type { JSX } from 'preact';
import { CheckCircleIcon, EyeOffIcon, ShieldCheckIcon } from './Icons';

export function ThreatModelPage(): JSX.Element {
  return (
    <section class="info-page" aria-labelledby="threat-model-title">
      <div class="info-page-header">
        <span class="hero-eyebrow">
          <ShieldCheckIcon size={14} />
          Minh bạch giới hạn bảo mật
        </span>
        <h2 id="threat-model-title" class="info-page-title">
          Mô hình mối đe dọa (Threat Model)
        </h2>
        <p class="info-page-lead">
          Hiểu đúng ExifScrub bảo vệ bạn khỏi rủi ro nào — và quan trọng hơn là <strong>không bảo vệ</strong> khỏi
          những rủi ro nào trước khi bạn chia sẻ tệp lên mạng.
        </p>
      </div>

      <div class="threat-grid">
        <article class="info-card info-card-protect">
          <div class="info-card-heading">
            <CheckCircleIcon size={20} />
            <h3>ExifScrub BẢO VỆ chống lại</h3>
          </div>
          <ul class="info-list">
            <li>
              <strong>Rò rỉ định vị &amp; thiết bị qua metadata ảnh:</strong> Xóa tọa độ GPS, hãng/model máy, số serial
              thân máy &amp; ống kính, thời gian chụp, phần mềm chỉnh sửa, tên tác giả, <code>XMP</code>,{' '}
              <code>IPTC</code> và manifest <code>C2PA/JUMBF</code>.
            </li>
            <li>
              <strong>Thumbnail nhúng &amp; dữ liệu nối đuôi:</strong> Loại bỏ hoàn toàn thumbnail EXIF/JFIF (vốn hay
              chứa ảnh gốc trước khi cắt) và dữ liệu ẩn sau điểm kết thúc tệp (<code>MPF</code>, gain map, chunk phụ).
            </li>
            <li>
              <strong>Metadata &amp; mã ẩn trong PDF:</strong> Viết lại toàn bộ cấu trúc sang tệp mới để xóa từ điển{' '}
              <code>Info</code>, luồng <code>XMP</code>, lịch sử sửa đổi tăng dần (<code>incremental updates</code>),{' '}
              <code>JavaScript</code>/<code>OpenAction</code>, tệp đính kèm, thumbnail trang và <code>Trailer ID</code>.
            </li>
            <li>
              <strong>Thông tin nhạy cảm được bạn che thủ công:</strong> Vùng Phủ đen đặc hoặc Pixelate khối lớn (không
              dùng blur) được vẽ đè trực tiếp thành điểm ảnh mới rồi chạy lại quy trình xóa EXIF/thumbnail.
            </li>
            <li>
              <strong>Rủi ro lộ tên tệp gốc &amp; máy chủ trung gian:</strong> Đổi tên xuất thành chuỗi ngẫu nhiên (
              <code>exif-scrub-*.ext</code>) và xử lý 100% trong RAM trình duyệt dưới CSP <code>connect-src &apos;none&apos;</code>.
            </li>
            <li>
              <strong>Bản đồ vị trí lộ ra ngoại tuyến &amp; liên kết OpenStreetMap tùy chọn:</strong> Dữ liệu đường
              biên quốc gia và tỉnh/thành (Natural Earth, Public Domain) được đóng gói sẵn để vẽ bằng SVG ngay trong RAM,
              không gọi Google Maps, API hay máy chủ bản đồ nào. Nếu ảnh gốc còn GPS và bạn tự bấm liên kết{' '}
              <em>Xem trên bản đồ trực tuyến</em> mở tab mới, tọa độ mới được gửi tới OpenStreetMap theo chủ đích của
              bạn; liên kết này bị ẩn ngay sau khi ảnh đã làm sạch/che vùng.
            </li>
          </ul>
        </article>

        <article class="info-card info-card-nonprotect">
          <div class="info-card-heading">
            <EyeOffIcon size={20} />
            <h3>ExifScrub KHÔNG bảo vệ chống lại</h3>
          </div>
          <ul class="info-list">
            <li>
              <strong>Khuôn mặt &amp; đặc điểm sinh trắc học:</strong> Công cụ không tự động nhận diện hay che khuôn
              mặt, hình xăm, vân tay hoặc dáng người nếu bạn không tự kéo khung che phủ đen.
            </li>
            <li>
              <strong>Bối cảnh lọt vào khung hình:</strong> Cảnh nhìn qua cửa sổ, tên cửa hàng, biển chỉ đường, thẻ tên,
              biển số xe ở góc xa hoặc hình phản chiếu qua kính/gương vẫn giúp người xem định vị được nơi chụp.
            </li>
            <li>
              <strong>Watermark ẩn &amp; dấu vân tay cảm biến (PRNU):</strong> Dấu thủy vân vô hình nhúng trực tiếp vào
              điểm ảnh bởi camera, ứng dụng hoặc do nền tảng mạng xã hội gắn lại sau khi bạn tải lên.
            </li>
            <li>
              <strong>So khớp bối cảnh bằng AI / OSINT:</strong> Mô hình thị giác máy tính có thể đoán vị trí địa lý chỉ
              từ kiến trúc, thảm thực vật, thời tiết hoặc đối chiếu với kho ảnh công khai.
            </li>
            <li>
              <strong>Chữ ký số &amp; Biểu mẫu PDF:</strong> Quá trình viết lại PDF sạch sẽ <strong>làm mất hiệu lực
              chữ ký số</strong> (digital signature) và loại bỏ form tương tác (<code>AcroForm/Widget</code>). Không dùng
              cho tài liệu cần giữ xác thực chữ ký điện tử pháp lý.
            </li>
            <li>
              <strong>Nội dung chữ, ảnh &amp; tên font nhúng trong trang PDF:</strong> Với PDF, công cụ chỉ xóa
              metadata cấu trúc; văn bản, số tài khoản hoặc hình ảnh nằm trên trang PDF{' '}
              <strong>vẫn hiển thị nguyên vẹn</strong>. Ngoài ra, <strong>tên font/subset nhúng</strong> (ví dụ dạng{' '}
              <code>ABCDEF+TimesNewRoman</code>) không thể xóa nếu không biến toàn bộ trang PDF thành ảnh (rasterize),
              nên vẫn có thể gián tiếp gợi ý hệ điều hành hoặc phần mềm văn phòng đã xuất tệp.
            </li>
            <li>
              <strong>PDF nén kiểu zip-bomb (<code>/ObjStm</code> / <code>FlateDecode</code> nén cực đại):</strong>{' '}
              Dù ExifScrub chặn tệp đầu vào &gt; 100 MB và quét cả cấu trúc lẫn byte thô, một tệp PDF ác ý có tỉ lệ nén
              cực cao vẫn có thể làm cạn RAM hoặc treo tab trình duyệt cục bộ (rủi ro DoS cục bộ, không gửi dữ liệu ra
              ngoài).
            </li>
            <li>
              <strong>Giới hạn &amp; mức che xem trước của gợi ý OCR cục bộ:</strong> OCR (<code>vie+eng</code>) có
              thể bỏ sót chữ nghiêng, mờ, viết tay hoặc gợi ý nhầm mã số; bạn luôn phải tự rà soát lại bằng mắt trước
              khi tải về. Trong bảng gợi ý, chuỗi xem trước (ví dụ <code>091***89</code>,{' '}
              <code>ab***@domain.com</code>) chỉ tồn tại tạm trong RAM để bạn phân biệt đúng vùng cần che; bản chép OCR
              thô bị xóa ngay sau khi khớp mẫu và không bao giờ ghi ra console hay storage.
            </li>
            <li>
              <strong>Khi bạn chủ động bấm liên kết OpenStreetMap:</strong> Bản đồ ngoại tuyến mặc định không gửi dữ
              liệu đi đâu; tuy nhiên nếu bạn tự bấm nút mở tab mới <em>Xem trên bản đồ trực tuyến</em> từ ảnh gốc còn
              GPS, tọa độ sẽ được gửi tới máy chủ OpenStreetMap (hệ thống luôn cảnh báo trước và ẩn nút này sau khi ảnh
              đã làm sạch/che vùng).
            </li>
          </ul>
        </article>
      </div>
    </section>
  );
}
