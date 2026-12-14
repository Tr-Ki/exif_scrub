import type { JSX } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { BatchProcessor, type BatchItem } from '../workers/batch';
import { buildCleanedZip } from '../workers/zip';
import { BatchToolbar } from './components/BatchToolbar';
import { DropZone } from './components/DropZone';
import { FileCard } from './components/FileCard';
import { Header } from './components/Header';
import { LayersIcon, ShieldCheckIcon, WifiOffIcon } from './components/Icons';
import { SelfVerifyPage } from './components/SelfVerifyPage';
import { ThreatModelPage } from './components/ThreatModelPage';

function detectPreferredTheme(): 'light' | 'dark' {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function App(): JSX.Element {
  const [theme, setTheme] = useState<'light' | 'dark'>(detectPreferredTheme);
  const [activeView, setActiveView] = useState<'workspace' | 'threat-model' | 'self-verify'>('workspace');
  const [stripIccProfile, setStripIccProfile] = useState(true);
  const [items, setItems] = useState<readonly BatchItem[]>([]);
  const processor = useMemo(() => new BatchProcessor(), []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const unsubscribe = processor.subscribe((next) => {
      setItems(next);
    });
    const handleUnload = () => {
      processor.dispose();
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      unsubscribe();
      processor.dispose();
    };
  }, [processor]);

  const handleFilesSelected = (files: readonly File[]) => {
    processor.enqueueFiles(files, { stripIccProfile });
  };

  const handleDownloadAllZip = () => {
    const entries = items
      .filter((item): item is BatchItem & { result: NonNullable<BatchItem['result']> } => item.status === 'done' && Boolean(item.result))
      .map((item) => ({
        filename: item.result.randomName,
        data: item.result.data,
      }));

    if (entries.length === 0) {
      return;
    }

    const zip = buildCleanedZip(entries);
    const blob = new Blob([new Uint8Array(zip.data)], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = zip.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1500);
  };

  return (
    <div class="app-shell">
      <Header
        theme={theme}
        onToggleTheme={() => {
          setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
        }}
        stripIccProfile={stripIccProfile}
        onToggleStripIcc={(next) => {
          setStripIccProfile(next);
        }}
      />

      <nav class="main-nav" aria-label="Điều hướng chính">
        <button
          type="button"
          class={activeView === 'workspace' ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
          aria-current={activeView === 'workspace' ? 'page' : undefined}
          onClick={() => {
            setActiveView('workspace');
          }}
        >
          <LayersIcon size={15} />
          <span>Làm sạch tệp</span>
        </button>
        <button
          type="button"
          class={activeView === 'threat-model' ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
          aria-current={activeView === 'threat-model' ? 'page' : undefined}
          onClick={() => {
            setActiveView('threat-model');
          }}
        >
          <ShieldCheckIcon size={15} />
          <span>Mô hình mối đe dọa</span>
        </button>
        <button
          type="button"
          class={activeView === 'self-verify' ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
          aria-current={activeView === 'self-verify' ? 'page' : undefined}
          onClick={() => {
            setActiveView('self-verify');
          }}
        >
          <WifiOffIcon size={15} />
          <span>Tự kiểm chứng</span>
        </button>
      </nav>

      <main>
        {activeView === 'threat-model' ? (
          <ThreatModelPage />
        ) : activeView === 'self-verify' ? (
          <SelfVerifyPage />
        ) : (
          <>
            <DropZone onFilesSelected={handleFilesSelected} />

            <BatchToolbar
              items={items}
              onDownloadAllZip={handleDownloadAllZip}
              onClearAll={() => {
                processor.clearAll();
              }}
            />

            {items.length > 0 ? (
              <ul class="file-list" aria-label="Danh sách ảnh đã chọn">
                {items.map((item) => (
                  <FileCard
                    key={item.id}
                    item={item}
                    onRemove={(id) => {
                      processor.removeItem(id);
                    }}
                    onApplyRedaction={(id, regions) => {
                      void processor.applyRedaction(id, regions, { stripIccProfile });
                    }}
                  />
                ))}
              </ul>
            ) : null}
          </>
        )}
      </main>

      <footer class="app-footer">
        ExifScrub (Giai đoạn 3) · Xử lý tệp 100% cục bộ không máy chủ · Mã nguồn mở MIT
      </footer>
    </div>
  );
}
