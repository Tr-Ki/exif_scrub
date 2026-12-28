# ExifScrub (`exif_scrub`)

A static web app running **100% in the browser** to inspect hidden metadata, protect your privacy, and strip EXIF/XMP/IPTC/C2PA/JUMBF data, embedded thumbnails, and trailing bytes from images and PDFs before sharing them online.

> **Status:** **Phases 1, 2 & 3 complete** (Allowlist EXIF/XMP/C2PA + pixel-first redaction + PDF rewrite + local `vie+eng` QR/OCR + Threat Model page + Self-Verification page + offline static-shell PWA). All unit tests, coverage thresholds, `exiftool-vendored` checks, core & lazy bundle budgets, Playwright E2E tests (Network/A11y/Redaction/PDF/OCR/Offline), and `npm audit` pass.

## Live Demo

- **Web App (Vercel Production):** https://exif-scrub.vercel.app
- All image cleaning, pixel redaction, PDF metadata stripping, and QR/OCR scanning run **100% locally in the browser** under strict HTTP security headers defined in [`vercel.json`](vercel.json) (`Content-Security-Policy` with `connect-src 'none'`, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`).
- Open `DevTools -> Network` on the live site to verify that **zero requests ever send image data or OCR text off your device**.

---

## Key Features

- **Batch Import & Web Worker Processing:** Drag and drop or select multiple images (`JPEG`, `PNG`, `WebP`, `HEIC/HEIF`) and `PDF` files. Processes **20 MB+** files smoothly without blocking the UI (safe limits: 100 MB / 100 MP).
- **PDF Metadata Stripping (Full Rewrite):** Parses PDFs with `pdf-lib` (local lazy chunk) and rewrites them into a clean new document to strip the `Info` dictionary (`Author`, `Creator`, `Producer`, `Title`, creation/modification dates), `XMP Metadata` streams, incremental update history (multiple `%%EOF`), `JavaScript`/`OpenAction`/`AA`, `EmbeddedFiles`, page thumbnails (`Thumb`), and `Trailer ID`. Explicitly rejects encrypted/password-protected or corrupted PDFs. **Note:** Visible text and images inside PDF pages are preserved — only structural file metadata is removed.
- **"What Your Photo Exposes" Risk Panel & Offline Location Map:** Classifies exposure as **High / Medium / Low** with clear plain-language explanations (GPS displayed as plain text — never embeds Google Maps, Maps APIs, `<iframe>`, or third-party tile servers). When a photo contains GPS data and the user explicitly opens the map panel, ExifScrub lazy-loads a local **Natural Earth** vector SVG chunk (`offline-map-lazy`, **~144 kB gzip**, under the 400 kB cap; Public Domain) showing the pin, accuracy circle, and scale comparison. Map geometry is simplified outside Vietnam & Southeast Asia. An optional *"Open on OpenStreetMap"* link opens in a new tab (`rel="noopener noreferrer"`) only after an explicit click and warning, and only for the original uncleaned image. Coordinates stay strictly in tab RAM and are never written to URL hashes or `localStorage`.
- **Fail-Closed Binary Allowlist Cleaning:** Keeps only the segments/chunks required to decode pixels and color, stripping everything else including `APP3–APP12`, `APP11` (JUMBF/C2PA), `APP15`, JFIF thumbnails, unknown PNG/WebP chunks, hidden sub-chunks inside `ANMF` frames, and any trailing bytes after `EOI`/`IEND`/RIFF.
- **Before / After Comparison & Re-Verification:** Displays size comparison, a cryptographically random filename `exif-scrub-<24hex>.<ext>` (`crypto.getRandomValues`), a list of removed fields, and an independent verification badge confirming **0 GPS fields, 0 device fields, 0 embedded thumbnails**. If re-verification fails, ExifScrub refuses to output the file (`VERIFICATION_FAILED`).
- **Single or Local ZIP Download:** Packages batches locally into `exif-scrub-batch-<24hex>.zip` using `fflate` (Store mode, no recompression).
- **Manual Pixel-First Redaction:** Drag with mouse, touch, or keyboard to select sensitive regions using **solid black (`#000000`)** or **coarse pixelation (`>= 16px`)** — never reversible Gaussian blur. Applying redaction rebuilds the image strictly from redacted pixels, re-runs allowlist stripping on all metadata and thumbnails, and revokes unredacted preview object URLs from RAM.
- **Local QR/Barcode & `vie+eng` OCR Suggestions (Suggest-Only):** Scans QR/barcodes via `BarcodeDetector` (with local `jsQR` fallback) and runs `tesseract.js-core` + bundled `vie+eng` data as a **local lazy chunk (~5.7 MB gzip)** inside a dedicated Worker under `connect-src 'none'`. Flags Vietnamese phone numbers, emails, 12-digit CCCD IDs, Vietnamese license plates, and bank account numbers for **manual user confirmation**.
- **OCR Heuristic Notes:**
  - *VN Phone Numbers:* Allows `.`, `-`, or spaces; blurry images where `0` is read as `O` may be missed.
  - *12-Digit CCCD:* Checks valid province prefixes (`001`–`096`); may falsely flag 12-digit order/tracking IDs starting with `001`–`096`.
  - *Bank Account Numbers:* Only suggests 8–16 digit sequences near context keywords (`STK`, `TK`, `account`, bank names) to minimize false positives.
- **Threat Model & Self-Verification Pages:** Transparently documents what ExifScrub protects against and what it does **not** (faces, visible surroundings, platform-side invisible watermarks, AI OSINT geolocation, invalidated PDF digital signatures after rewrite, visible text/images inside PDFs). Guides users to inspect DevTools Network and `<meta>` CSP policy directly.
- **Offline Static-Shell PWA:** Service Worker ([`src/sw.ts`](src/sw.ts), see [ADR-002](docs/adr/ADR-002-pwa-offline-static-cache.md)) caches only static app shell HTML/JS/CSS — never precaches the ~5.7 MB OCR bundle and strictly forbids caching user images, PDFs, or `blob:` URLs.
- **UX & Accessibility:** Light/Dark mode, responsive mobile layout, **0 critical/serious WCAG 2.2 AA violations** (verified via `@axe-core/playwright`).

---

## Design Decision: Binary Allowlist vs. Canvas Re-encode or Denylist

1. **Lossless Quality Preservation:** Re-encoding every image through `<canvas>.toBlob()` degrades JPEG quality and alters file sizes. For **JPEG (`Orientation = 1`)**, **PNG**, and **WebP**, ExifScrub parses binary structure and preserves compressed pixel bytes verbatim.
2. **Why Allowlist over Denylist:** Denylists easily miss new or proprietary vendor blocks (`APP11` JUMBF/C2PA manifests, `APP3–APP12`, Apple `iDOT`, PNG `caBX`/`prVW`, WebP `JUNK`/`LIST`, hidden `APP0 JFIF` thumbnails, or MPF/UltraHDR gain maps appended after `EOI`). An allowlist retains only what rendering needs (plus a validated ICC color profile if kept) and drops everything else automatically.
3. **Correct `Orientation ≠ 1` Handling:** Detects JPEG `Orientation > 1`, validates `SOF` dimensions before decoding (decompression bomb protection), avoids double-rotation with browsers that auto-orient `ImageBitmap`, bakes the rotation into pixels at 95% quality, and then runs stripping and re-verification.
4. **HEIC/HEIF & Canvas Fallback:** Decodes HEIC locally via embedded `libheif-js` WASM (zero network `fetch`) into a clean JPEG. Canvas re-encoding is used only when unavoidable (HEIC, `Orientation > 1`, or mildly malformed containers that decode safely) and is clearly indicated to the user.

---

## Architecture

```text
src/
├── core/               # Pure TypeScript processing core (DOM-independent)
│   ├── format.ts       # Magic-byte format detection
│   ├── filename.ts     # Random exif-scrub-* filenames via crypto.getRandomValues
│   ├── inspect.ts      # Metadata inspection (exifr + WebP RIFF + raw marker scan)
│   ├── jpeg.ts         # Lossless JPEG allowlist filter (normalizes JFIF, strips APP11/MPF/trailing)
│   ├── png.ts          # Lossless PNG allowlist filter + CRC-32 & critical chunk checks
│   ├── webp.ts         # Lossless WebP allowlist filter + ANMF sub-chunk & RIFF size handling
│   ├── orientation.ts  # Pre-decode dimension checks + Orientation ≠ 1 baking + canvas fallback
│   ├── heic.ts         # Local libheif-js WASM decoding for HEIC/HEIF
│   ├── verify.ts       # Independent post-clean allowlist + exifr verification (fail-closed)
│   └── clean.ts        # Unified inspect → strip/bake → verify pipeline
├── workers/            # Multi-threading & memory management
│   ├── clean.worker.ts # Non-blocking Web Worker for image cleaning
│   ├── batch.ts        # Queue (concurrency 1–2), 50/100 MB safety thresholds
│   ├── object-urls.ts  # Tracks and revokes all URL.createObjectURL instances
│   └── zip.ts          # Local ZIP bundling via fflate (Store mode)
└── ui/                 # Preact UI + CSS custom properties (Light/Dark)
```

---

## Installation, Development & Verification

```bash
# Install dependencies
npm install

# Run local dev server
npm run dev

# Build static output and preview
npm run build
npm run preview

# Fast check (TypeScript + ESLint + Floor Guard against external URLs/storage/stubs)
npm run check:fast

# Task-level check (check:fast + Vitest >= 80% coverage + exiftool-vendored)
npm run check:task

# Full verification (check:task + build + <=150 kB bundle budget + Playwright E2E + npm audit)
npm run check:full
```

---

## Threat Model Summary & Known Limitations

- **Protects against:** Leaked GPS coordinates, camera model/serial, capture timestamps, editing software, author tags, C2PA/JUMBF manifests, trailing data after `EOI`/`IEND`/RIFF (gain maps, MPF sidecar images), **EXIF/JFIF embedded thumbnails**, PDF metadata/scripts/incremental updates, redacted QR/text regions, original filename leaks, and server-side storage risk (everything runs locally under `connect-src 'none'`).
- **Does NOT protect against:** Faces, window backgrounds, signage, visible PDF page content and **embedded font subset names** (`ABCDEF+FontName`, which cannot be stripped without rasterizing pages), pathological zip-bomb PDFs (`/ObjStm`/`FlateDecode` under 100 MB that can still exhaust tab RAM), unredacted sensitive text missed by OCR on blurry/tilted images (note: OCR preview cards temporarily hold masked strings like `091***89` in RAM for confirmation while discarding raw OCR text immediately), platform-added invisible watermarks, or AI OSINT geolocation.
- **Known Limitations:**
  1. **Real iPhone HEIC files untested E2E:** `libheif-js` WASM decoding is covered by unit tests with mock `HeifDecoder`/RGBA frames and corrupted-file checks, not yet E2E-tested with real iOS 17/18 `.heic` captures.
  2. **Cross-browser E2E (Firefox / Safari):** Playwright E2E runs on Chromium Desktop only; older Safari `OffscreenCanvas` behavior in Workers relies on the main-thread fallback and has not been verified on Safari hardware.
  3. **PNG/WebP EXIF `Orientation`:** Automatic rotation baking currently applies to **JPEG** only; stripping `eXIf`/`EXIF` from a PNG/WebP with `Orientation ≠ 1` may display raw unrotated pixels.
  4. **Optional ICC Color Profiles (non-redacted images):** If the user disables *"Also remove ICC color profiles"*, allowlisted sRGB/Display P3 ICC chunks are preserved during standard cleaning. Pixel-redacted outputs always force ICC removal.
  5. **Memory limits & PDF zip-bombs / font names:** Files >25 MB run sequentially (`concurrency = 1`) and files >100 MB / 100 MP are safely rejected, though extreme `/ObjStm` compression under 100 MB can still pressure RAM and embedded PDF font names remain intact.
  6. **Two HEIC WASM chunks on disk (`~1,402 kB` total):** Because Vite bundles separate graphs for the **Web Worker** (`clean.worker.ts`) and the **main-thread fallback** (`batch.ts`), `dist/assets/` contains two `heic-wasm-*.js` files (`~701 kB` each), though a user's browser downloads at most **one** chunk (`~701 kB` gzip) when processing HEIC.
  7. **Simplified offline map outside Southeast Asia:** Bundled Natural Earth vectors include country and regional administrative boundaries only (no streets) and are simplified more aggressively outside Southeast Asia to stay under 150 kB gzip.

---

## Project Phases

- **Phase 1:** Byte-level allowlist stripping for JPEG/PNG/WebP/HEIC, risk panel, Before/After comparison, ZIP download.
- **Phase 2:** Manual pixel-first redaction (solid black / coarse pixelation), PDF metadata rewriting (invalidates digital signatures & interactive forms), local QR + `vie+eng` OCR suggestions.
- **Phase 3:** Threat Model page, Network/CSP Self-Verification page, static-shell offline PWA.

---

## Internal Documentation & License

- [SPEC.md](SPEC.md) | [spec/capability-map.md](spec/capability-map.md) | [CONSTRAINTS.md](CONSTRAINTS.md) | [SECURITY.md](SECURITY.md) | [ADR-001](docs/adr/ADR-001-allowlist-bundle-ratchet.md) | [ADR-002](docs/adr/ADR-002-pwa-offline-static-cache.md)
- Released under the [MIT License](LICENSE).
