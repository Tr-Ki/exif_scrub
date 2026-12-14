import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { RedactionRegion } from '../../core/redact';

export interface RedactionEditorProps {
  readonly afterUrl: string;
  readonly filename: string;
  readonly onApplyRedaction: (regions: readonly RedactionRegion[]) => void;
}

interface EditorState {
  readonly regions: readonly RedactionRegion[];
  readonly selectedIndex: number | null;
}

const MIN_BOX_SIZE = 4;

export function RedactionEditor({ afterUrl, filename, onApplyRedaction }: RedactionEditorProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const [mode, setMode] = useState<'blackout' | 'pixelate'>('blackout');
  const [imageSize, setImageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [history, setHistory] = useState<readonly EditorState[]>([{ regions: [], selectedIndex: null }]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [draftBox, setDraftBox] = useState<RedactionRegion | null>(null);

  const current = history[historyIdx] ?? { regions: [], selectedIndex: null };
  const canUndo = historyIdx > 0;
  const canRedo = historyIdx < history.length - 1;

  const pushState = (nextRegions: readonly RedactionRegion[], selectedIndex: number | null) => {
    const nextHistory = history.slice(0, historyIdx + 1);
    nextHistory.push({ regions: nextRegions, selectedIndex });
    setHistory(nextHistory);
    setHistoryIdx(nextHistory.length - 1);
  };

  useEffect(() => {
    let active = true;
    const img = new Image();
    img.onload = () => {
      if (!active) {
        return;
      }
      imgRef.current = img;
      setImageSize({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.src = afterUrl;

    return () => {
      active = false;
      img.onload = null;
      img.src = '';
      imgRef.current = null;
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, [afterUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || imageSize.w === 0 || imageSize.h === 0) {
      return;
    }
    canvas.width = imageSize.w;
    canvas.height = imageSize.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);

    const allBoxes = draftBox ? [...current.regions, draftBox] : current.regions;
    allBoxes.forEach((box, idx) => {
      const isDraft = draftBox !== null && idx === allBoxes.length - 1;
      const isSelected = !isDraft && idx === current.selectedIndex;

      if (box.mode === 'blackout') {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.88)';
        ctx.fillRect(box.x, box.y, box.width, box.height);
      } else {
        ctx.fillStyle = 'rgba(16, 185, 129, 0.28)';
        ctx.fillRect(box.x, box.y, box.width, box.height);
      }

      ctx.lineWidth = Math.max(2, Math.round(Math.max(imageSize.w, imageSize.h) / 300));
      ctx.strokeStyle = isSelected ? '#38bdf8' : box.mode === 'blackout' ? '#ef4444' : '#10b981';
      ctx.setLineDash(isDraft ? [6, 4] : []);
      ctx.strokeRect(box.x, box.y, box.width, box.height);
      ctx.setLineDash([]);
    });
  }, [imageSize, current.regions, current.selectedIndex, draftBox]);

  const toImageCoords = (clientX: number, clientY: number): { x: number; y: number } => {
    const canvas = canvasRef.current;
    if (!canvas || imageSize.w === 0 || imageSize.h === 0) {
      return { x: 0, y: 0 };
    }
    const rect = canvas.getBoundingClientRect();
    const scaleX = imageSize.w / Math.max(rect.width, 1);
    const scaleY = imageSize.h / Math.max(rect.height, 1);
    return {
      x: Math.max(0, Math.min(imageSize.w, Math.round((clientX - rect.left) * scaleX))),
      y: Math.max(0, Math.min(imageSize.h, Math.round((clientY - rect.top) * scaleY))),
    };
  };

  const handlePointerDown = (e: PointerEvent) => {
    const canvas = canvasRef.current;
    if (!canvas || imageSize.w === 0) {
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    const pt = toImageCoords(e.clientX, e.clientY);
    dragStartRef.current = pt;
    setDraftBox({ x: pt.x, y: pt.y, width: 0, height: 0, mode });
  };

  const handlePointerMove = (e: PointerEvent) => {
    const start = dragStartRef.current;
    if (!start) {
      return;
    }
    const pt = toImageCoords(e.clientX, e.clientY);
    const x = Math.min(start.x, pt.x);
    const y = Math.min(start.y, pt.y);
    const width = Math.abs(pt.x - start.x);
    const height = Math.abs(pt.y - start.y);
    setDraftBox({ x, y, width, height, mode });
  };

  const finishDrag = (e: PointerEvent) => {
    const start = dragStartRef.current;
    if (!start) {
      return;
    }
    dragStartRef.current = null;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already released
    }
    const pt = toImageCoords(e.clientX, e.clientY);
    const x = Math.min(start.x, pt.x);
    const y = Math.min(start.y, pt.y);
    const width = Math.abs(pt.x - start.x);
    const height = Math.abs(pt.y - start.y);
    setDraftBox(null);

    if (width >= MIN_BOX_SIZE && height >= MIN_BOX_SIZE) {
      const next = [...current.regions, { x, y, width, height, mode }];
      pushState(next, next.length - 1);
    }
  };

  const addKeyboardPresetRegion = () => {
    if (imageSize.w === 0 || imageSize.h === 0) {
      return;
    }
    const w = Math.max(MIN_BOX_SIZE, Math.round(imageSize.w * 0.35));
    const h = Math.max(MIN_BOX_SIZE, Math.round(imageSize.h * 0.2));
    const x = Math.max(0, Math.round((imageSize.w - w) / 2));
    const y = Math.max(0, Math.round((imageSize.h - h) / 2));
    const next = [...current.regions, { x, y, width: w, height: h, mode }];
    pushState(next, next.length - 1);
  };

  const updateSelectedRegion = (updater: (box: RedactionRegion) => RedactionRegion) => {
    const idx = current.selectedIndex;
    if (idx === null) {
      return;
    }
    const existing = current.regions[idx];
    if (!existing) {
      return;
    }
    const next = current.regions.map((r, i) => (i === idx ? updater(r) : r));
    pushState(next, idx);
  };

  const removeRegion = (idx: number) => {
    const next = current.regions.filter((_, i) => i !== idx);
    const nextSelected = next.length === 0 ? null : Math.min(idx, next.length - 1);
    pushState(next, nextSelected);
  };

  const handleCanvasKeyDown = (e: KeyboardEvent) => {
    if (current.selectedIndex === null) {
      return;
    }
    const step = e.shiftKey ? Math.max(10, Math.round(imageSize.w * 0.05)) : Math.max(2, Math.round(imageSize.w * 0.01));
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeRegion(current.selectedIndex);
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      updateSelectedRegion((b) =>
        e.altKey
          ? { ...b, width: Math.max(MIN_BOX_SIZE, b.width - step) }
          : { ...b, x: Math.max(0, b.x - step) },
      );
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      updateSelectedRegion((b) =>
        e.altKey
          ? { ...b, width: Math.min(imageSize.w - b.x, b.width + step) }
          : { ...b, x: Math.min(Math.max(0, imageSize.w - b.width), b.x + step) },
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      updateSelectedRegion((b) =>
        e.altKey
          ? { ...b, height: Math.max(MIN_BOX_SIZE, b.height - step) }
          : { ...b, y: Math.max(0, b.y - step) },
      );
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      updateSelectedRegion((b) =>
        e.altKey
          ? { ...b, height: Math.min(imageSize.h - b.y, b.height + step) }
          : { ...b, y: Math.min(Math.max(0, imageSize.h - b.height), b.y + step) },
      );
    }
  };

  const handleApply = () => {
    if (current.regions.length === 0) {
      return;
    }
    const regionsCopy = [...current.regions];
    // Dispose temporary preview canvas before triggering pixel-first worker export
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    imgRef.current = null;
    onApplyRedaction(regionsCopy);
  };

  return (
    <div class="redact-section">
      <h3 class="section-heading">Che vùng nhạy cảm thủ công</h3>

      <div class="notice-box" role="note">
        <strong>Vì sao không dùng làm mờ (blur)?</strong> Thuật toán làm mờ Gauss có thể bị đảo ngược một phần để khôi
        phục chữ/số. ExifScrub chỉ dùng <strong>Phủ đen đặc (mặc định)</strong> hoặc{' '}
        <strong>Pixelate khối lớn</strong>, ghi đè trực tiếp lên điểm ảnh mới và xóa sạch metadata + thumbnail EXIF.
      </div>

      <div class="redact-toolbar">
        <div class="redact-controls-group" role="group" aria-label="Chọn kiểu che vùng">
          <button
            type="button"
            class={mode === 'blackout' ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
            aria-pressed={mode === 'blackout'}
            onClick={() => {
              setMode('blackout');
            }}
          >
            Phủ đen (Mặc định)
          </button>
          <button
            type="button"
            class={mode === 'pixelate' ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
            aria-pressed={mode === 'pixelate'}
            onClick={() => {
              setMode('pixelate');
            }}
          >
            Pixelate khối lớn
          </button>
        </div>

        <div class="redact-controls-group">
          <button type="button" class="btn btn-sm" onClick={addKeyboardPresetRegion}>
            + Thêm khung bằng bàn phím
          </button>
          <button
            type="button"
            class="btn btn-sm"
            disabled={!canUndo}
            onClick={() => {
              if (canUndo) {
                setHistoryIdx((i) => i - 1);
              }
            }}
          >
            Hoàn tác
          </button>
          <button
            type="button"
            class="btn btn-sm"
            disabled={!canRedo}
            onClick={() => {
              if (canRedo) {
                setHistoryIdx((i) => i + 1);
              }
            }}
          >
            Làm lại
          </button>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            disabled={current.regions.length === 0}
            onClick={handleApply}
          >
            Áp dụng che &amp; tạo ảnh sạch ({current.regions.length})
          </button>
        </div>
      </div>

      <div class="redact-canvas-wrap">
        <canvas
          ref={canvasRef}
          tabIndex={0}
          class="redact-canvas"
          aria-label={`Khung vẽ vùng che cho ${filename}. Kéo chuột hoặc chạm để chọn hình chữ nhật, dùng phím mũi tên để di chuyển vùng đang chọn, Alt+mũi tên để đổi kích thước, Delete để xóa.`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onKeyDown={handleCanvasKeyDown}
        />
      </div>

      {current.regions.length > 0 ? (
        <ul class="redact-region-list" aria-label="Danh sách vùng che đã chọn">
          {current.regions.map((region, idx) => (
            <li
              key={`${idx}-${region.x}-${region.y}`}
              class={idx === current.selectedIndex ? 'redact-region-item redact-region-item-active' : 'redact-region-item'}
            >
              <span>
                Vùng #{idx + 1}:{' '}
                <strong>{region.mode === 'blackout' ? 'Phủ đen' : 'Pixelate khối lớn'}</strong> ·{' '}
                <span class="mono-value">
                  ({region.x}, {region.y}) {region.width}×{region.height}px
                </span>
              </span>
              <div class="redact-controls-group">
                <button
                  type="button"
                  class="btn btn-sm"
                  aria-pressed={idx === current.selectedIndex}
                  onClick={() => {
                    pushState(current.regions, idx);
                  }}
                >
                  Chọn
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  aria-label={`Xóa vùng che số ${idx + 1}`}
                  onClick={() => {
                    removeRegion(idx);
                  }}
                >
                  Xóa vùng
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
