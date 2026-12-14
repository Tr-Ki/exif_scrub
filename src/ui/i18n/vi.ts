import type { CleanErrorCode, ReencodeReason, RiskLevel } from '../../core/types';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function riskLabelVi(risk: RiskLevel): string {
  switch (risk) {
    case 'high':
      return 'Rủi ro cao';
    case 'medium':
      return 'Trung bình';
    case 'low':
      return 'Thấp';
  }
}

export function errorMessageVi(code: CleanErrorCode, detail: string): string {
  switch (code) {
    case 'UNSUPPORTED_FORMAT':
      return 'Định dạng tệp không được hỗ trợ. Vui lòng chọn ảnh JPEG, PNG, WebP, HEIC/HEIF hoặc PDF.';
    case 'CORRUPT_HEADER':
      return `Tệp có vẻ bị hỏng hoặc cấu trúc không hợp lệ (${detail}).`;
    case 'FILE_TOO_LARGE':
      return 'Tệp vượt quá giới hạn an toàn 100 MB nên không thể xử lý trên trình duyệt.';
    case 'PIXEL_DIMENSIONS_EXCEEDED':
      return 'Độ phân giải ảnh quá lớn (vượt 100 Megapixel), có thể gây tràn bộ nhớ thiết bị.';
    case 'HEIC_DECODE_FAILED':
      return 'Không thể giải mã tệp HEIC/HEIF này. Hãy thử ảnh khác hoặc chuyển đổi trước.';
    case 'VERIFICATION_FAILED':
      return `Kiểm tra sau làm sạch thất bại (${detail}). Để bảo vệ an toàn, tệp này không được phép tải xuống.`;
    case 'CANVAS_UNAVAILABLE':
      return 'Trình duyệt hiện tại không hỗ trợ vẽ Canvas cần thiết để xoay hoặc chuyển đổi ảnh.';
    case 'ENCRYPTED_PDF':
      return 'Tệp PDF được đặt mật khẩu bảo vệ nên không thể xóa metadata.';
  }
}

export function reencodeNoticeVi(reason: ReencodeReason, keptIcc: boolean): string {
  switch (reason) {
    case 'none':
      return keptIcc
        ? 'Xóa trực tiếp metadata ở cấp byte (không mã hóa lại, giữ nguyên chất lượng ảnh gốc và hồ sơ màu ICC).'
        : 'Xóa trực tiếp metadata ở cấp byte (không mã hóa lại, giữ nguyên 100% chất lượng ảnh gốc).';
    case 'orientation-bake':
      return 'Ảnh gốc có Orientation bị lệch. ExifScrub đã xoay thẳng pixel (JPEG chất lượng 95%) trước khi xóa EXIF để ảnh không bị lật ngược.';
    case 'heic-convert':
      return 'Ảnh HEIC/HEIF đã được giải mã cục bộ sang JPEG sạch (chất lượng 95%) và xóa toàn bộ metadata.';
    case 'canvas-fallback':
      return 'Cấu trúc tệp gốc bị lỗi nhẹ nên ExifScrub dùng phương án dự phòng vẽ lại qua Canvas để làm sạch hoàn toàn; chất lượng ảnh có thể giảm nhẹ.';
    case 'redaction':
      return 'Ảnh đã được tạo mới từ pixel sau khi che vùng nhạy cảm và xóa toàn bộ metadata kèm thumbnail nhúng.';
  }
}
