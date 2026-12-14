/// <reference types="vite/client" />

declare module 'virtual:ocr-wasm' {
  export default function getOcrWasmBytes(): Uint8Array;
}

declare module 'virtual:tessdata-vie' {
  export default function getVieCompressedTrainedData(): Uint8Array;
}

declare module 'virtual:tessdata-eng' {
  export default function getEngCompressedTrainedData(): Uint8Array;
}

declare module 'tesseract.js-core/tesseract-core-lstm.js' {
  export interface TesseractFsLike {
    mkdir(path: string): void;
    writeFile(path: string, data: Uint8Array): void;
    stat?(path: string): unknown;
  }

  export interface TessBaseApiInstance {
    Init(datapath: string, lang: string, oem: number): number;
    SetImage(dataPtr: number, width: number, height: number, bytesPerPixel: number, bytesPerLine: number): void;
    SetSourceResolution(ppi: number): void;
    Recognize(): number;
    GetTSVText(pageNumber: number): string;
    Clear(): void;
    End(): void;
  }

  export interface TesseractCoreInstance {
    FS: TesseractFsLike;
    TessBaseAPI: new () => TessBaseApiInstance;
    HEAPU8: Uint8Array;
    _malloc(size: number): number;
    _free(ptr: number): void;
    destroy?(obj: unknown): void;
  }

  export default function createTesseractCore(options?: {
    wasmBinary?: Uint8Array;
    locateFile?: (path: string, prefix?: string) => string;
    print?: (text: string) => void;
    printErr?: (text: string) => void;
  }): Promise<TesseractCoreInstance>;
}
